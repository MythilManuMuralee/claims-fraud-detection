using ClaimsFraud.Api.Models;
using Microsoft.AspNetCore.Http;

namespace ClaimsFraud.Api.Services;

public sealed class DocumentStorageService(IWebHostEnvironment environment, IConfiguration configuration)
{
    private const long MaximumFileSize = 10 * 1024 * 1024;
    private static readonly IReadOnlyDictionary<string, string> SupportedTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        [".pdf"] = "application/pdf",
        [".png"] = "image/png",
        [".jpg"] = "image/jpeg",
        [".jpeg"] = "image/jpeg"
    };

    private readonly string _root = Path.GetFullPath(
        Path.IsPathRooted(configuration["Documents:StoragePath"] ?? string.Empty)
            ? configuration["Documents:StoragePath"]!
            : Path.Combine(environment.ContentRootPath, configuration["Documents:StoragePath"] ?? Path.Combine("App_Data", "uploads")));

    public IReadOnlyList<string> Validate(IFormFile? file, bool required)
    {
        if (file is null || file.Length == 0)
        {
            return required ? ["Upload the required document."] : [];
        }

        if (file.Length > MaximumFileSize)
        {
            return ["Each document must be 10 MB or smaller."];
        }

        var extension = Path.GetExtension(file.FileName);
        if (!SupportedTypes.TryGetValue(extension, out var expectedType)
            || !string.Equals(file.ContentType, expectedType, StringComparison.OrdinalIgnoreCase))
        {
            return ["Upload a PDF, PNG, or JPEG document."];
        }

        return [];
    }

    public async Task<ClaimDocument> SaveAsync(int claimId, string purpose, IFormFile file, CancellationToken cancellationToken)
    {
        Directory.CreateDirectory(_root);
        var extension = Path.GetExtension(file.FileName).ToLowerInvariant();
        var storedFileName = $"{Guid.NewGuid():N}{extension}";
        var destination = Path.Combine(_root, storedFileName);

        await using (var stream = new FileStream(destination, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, FileOptions.Asynchronous))
        {
            await file.CopyToAsync(stream, cancellationToken);
        }

        return new ClaimDocument
        {
            ClaimId = claimId,
            Purpose = purpose,
            OriginalFileName = Path.GetFileName(file.FileName),
            StoredFileName = storedFileName,
            ContentType = SupportedTypes[extension],
            SizeBytes = file.Length,
            UploadedAt = DateTimeOffset.UtcNow
        };
    }

    public string ResolveStoredFile(string storedFileName)
    {
        if (Path.GetFileName(storedFileName) != storedFileName)
        {
            throw new InvalidOperationException("The stored file name is invalid.");
        }

        var fullPath = Path.GetFullPath(Path.Combine(_root, storedFileName));
        if (!fullPath.StartsWith(_root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException("The stored file path is outside the document directory.");
        }

        return fullPath;
    }

    public void DeleteStoredFiles(IEnumerable<string> storedFileNames)
    {
        foreach (var storedFileName in storedFileNames)
        {
            var path = ResolveStoredFile(storedFileName);
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }
    }
}
