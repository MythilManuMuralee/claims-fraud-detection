using ClaimsFraud.Api.Services;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;

namespace ClaimsFraud.Tests;

public sealed class DocumentStorageServiceTests
{
    [Fact]
    public void ValidatesRequiredOptionalSizeAndContentTypeRules()
    {
        var service = CreateService(Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N")));
        var validPdf = CreateFile("evidence.pdf", "application/pdf", new byte[] { 1, 2, 3 });
        var unsupported = CreateFile("evidence.exe", "application/octet-stream", new byte[] { 1 });
        var mismatched = CreateFile("evidence.pdf", "image/png", new byte[] { 1 });
        var oversized = CreateFile("large.pdf", "application/pdf", new byte[10 * 1024 * 1024 + 1]);

        Assert.Empty(service.Validate(null, required: false));
        Assert.NotEmpty(service.Validate(null, required: true));
        Assert.Empty(service.Validate(validPdf, required: true));
        Assert.NotEmpty(service.Validate(unsupported, required: false));
        Assert.NotEmpty(service.Validate(mismatched, required: false));
        Assert.NotEmpty(service.Validate(oversized, required: false));
    }

    [Fact]
    public async Task SavesResolvesAndDeletesOnlyStoredFileNames()
    {
        var root = Path.Combine(Path.GetTempPath(), "ClaimsFraudTests", Guid.NewGuid().ToString("N"));
        var service = CreateService(root);
        try
        {
            var file = CreateFile("police-report.pdf", "application/pdf", new byte[] { 10, 20, 30 });
            var document = await service.SaveAsync(12, "PoliceReport", file, CancellationToken.None);
            var resolved = service.ResolveStoredFile(document.StoredFileName);

            Assert.Equal("police-report.pdf", document.OriginalFileName);
            Assert.True(File.Exists(resolved));
            Assert.Throws<InvalidOperationException>(() => service.ResolveStoredFile("..\\outside.pdf"));

            service.DeleteStoredFiles([document.StoredFileName]);
            Assert.False(File.Exists(resolved));
        }
        finally
        {
            if (Directory.Exists(root))
            {
                Directory.Delete(root, recursive: true);
            }
        }
    }

    private static DocumentStorageService CreateService(string path)
    {
        var environment = new TestWebHostEnvironment { ContentRootPath = Path.GetTempPath() };
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Documents:StoragePath"] = path })
            .Build();
        return new DocumentStorageService(environment, configuration);
    }

    private static FormFile CreateFile(string name, string contentType, byte[] contents)
    {
        var stream = new MemoryStream(contents);
        return new FormFile(stream, 0, stream.Length, "file", name)
        {
            Headers = new HeaderDictionary { ["Content-Type"] = contentType }
        };
    }

    private sealed class TestWebHostEnvironment : IWebHostEnvironment
    {
        public string ApplicationName { get; set; } = "ClaimsFraud.Tests";
        public IFileProvider WebRootFileProvider { get; set; } = new NullFileProvider();
        public string WebRootPath { get; set; } = Path.GetTempPath();
        public string EnvironmentName { get; set; } = "Development";
        public string ContentRootPath { get; set; } = Path.GetTempPath();
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }
}
