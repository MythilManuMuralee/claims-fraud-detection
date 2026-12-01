using System.Text.Json.Nodes;
using ClaimsFraud.Api.Services;

namespace ClaimsFraud.Tests;

/// <summary>Loads the real fraud-rules.json (copied next to the test assembly) with optional edits.</summary>
public static class TestRules
{
    public static string RealPath => Path.Combine(AppContext.BaseDirectory, "Config", "fraud-rules.json");

    public static FraudRulesOptions Real() => FraudRulesOptions.Load(RealPath);

    public static string EditedJson(Action<JsonArray> edit)
    {
        var root = JsonNode.Parse(File.ReadAllText(RealPath))!;
        edit(root["fraudDetectionRules"]!.AsArray());
        return root.ToJsonString();
    }

    public static JsonNode Rule(JsonArray rules, string ruleId) =>
        rules.Single(node => node!["ruleId"]!.GetValue<string>() == ruleId)!;

    public static FraudRulesOptions Edited(Action<JsonArray> edit) =>
        FraudRulesOptions.Parse(EditedJson(edit));

    public static FraudRulesOptions WithWeight(string ruleId, decimal weight) =>
        Edited(rules => Rule(rules, ruleId)["weight"] = weight);

    /// <summary>Writes an edited copy to a temp file and returns its path.</summary>
    public static string WriteEdited(Action<JsonArray> edit)
    {
        var path = Path.Combine(Path.GetTempPath(), "ClaimsFraudTests", Guid.NewGuid().ToString("N") + ".json");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, EditedJson(edit));
        return path;
    }
}
