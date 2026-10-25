using System.Diagnostics;
using System.Text.Json.Serialization;
using Microsoft.Diagnostics.NETCore.Client;

namespace Loginu.Profiler;

/// <summary>Processus .NET de la machine, auquel le profileur peut s'attacher.</summary>
internal sealed record DotnetProcess(
    [property: JsonPropertyName("pid")] int Pid,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("commandLine")] string CommandLine);

[JsonSerializable(typeof(List<DotnetProcess>))]
internal sealed partial class ProcessJson : JsonSerializerContext;

internal static class ProcessList
{
    /// <summary>
    /// Processus .NET Core 3 et plus qui publient un port de diagnostic (ceux de l'utilisateur
    /// courant), sauf celui-ci.
    /// </summary>
    public static List<DotnetProcess> List()
    {
        var self = Environment.ProcessId;
        return DiagnosticsClient.GetPublishedProcesses()
            .Where(pid => pid != self)
            .Select(pid => new DotnetProcess(pid, NameOf(pid), CommandLineOf(pid)))
            .Where(p => p.Name.Length > 0)
            .OrderBy(p => p.Name, StringComparer.OrdinalIgnoreCase)
            .ToList();
    }

    public static string NameOf(int pid)
    {
        try
        {
            using var process = Process.GetProcessById(pid);
            // `dotnet MonApp.dll` : le nom de l'assembly plutôt que « dotnet ».
            var command = CommandLineOf(pid);
            if (process.ProcessName == "dotnet" && command.Length > 0)
            {
                var dll = command.Split(' ', StringSplitOptions.RemoveEmptyEntries)
                    .FirstOrDefault(a => a.EndsWith(".dll", StringComparison.OrdinalIgnoreCase));
                if (dll is not null)
                {
                    return Path.GetFileNameWithoutExtension(dll);
                }
            }
            return process.ProcessName;
        }
        catch (ArgumentException)
        {
            return "";
        }
        catch (InvalidOperationException)
        {
            return "";
        }
    }

    /// <summary>Ligne de commande (Linux : `/proc/{pid}/cmdline` ; ailleurs : le chemin du programme).</summary>
    private static string CommandLineOf(int pid)
    {
        try
        {
            var cmdline = $"/proc/{pid}/cmdline";
            if (File.Exists(cmdline))
            {
                return File.ReadAllText(cmdline).Replace('\0', ' ').Trim();
            }
            using var process = Process.GetProcessById(pid);
            return process.MainModule?.FileName ?? "";
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException
            or InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            return "";
        }
    }
}
