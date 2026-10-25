using System.Xml;
using System.Xml.Linq;

namespace Loginu.Profiler;

/// <summary>Application .NET Framework (EF6) : son fichier de configuration et son dossier d'assemblies.</summary>
internal sealed record Ef6Target(string Config, string Bin, bool IsWeb)
{
    /// <summary>
    /// Dossier d'un site (web.config, assemblies dans bin/), dossier d'une application
    /// (`MonApp.exe.config`), exécutable ou fichier .config.
    /// </summary>
    public static Ef6Target Resolve(string target)
    {
        var path = Path.GetFullPath(target);
        if (Directory.Exists(path))
        {
            var web = Path.Combine(path, "web.config");
            if (File.Exists(web) || File.Exists(Path.Combine(path, "Web.config")))
            {
                return new Ef6Target(File.Exists(web) ? web : Path.Combine(path, "Web.config"), Path.Combine(path, "bin"), true);
            }
            var configs = Directory.GetFiles(path, "*.exe.config");
            if (configs.Length == 1)
            {
                return new Ef6Target(configs[0], path, false);
            }
            var exes = Directory.GetFiles(path, "*.exe");
            return exes.Length == 1
                ? new Ef6Target(exes[0] + ".config", path, false)
                : throw new ArgumentException(configs.Length + exes.Length == 0
                    ? $"Ni web.config ni application (.exe) dans {path}."
                    : $"Plusieurs applications dans {path} : indiquez l'exécutable ou son .config.");
        }
        if (path.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && File.Exists(path))
        {
            return new Ef6Target(path + ".config", Path.GetDirectoryName(path)!, false);
        }
        if (path.EndsWith(".config", StringComparison.OrdinalIgnoreCase) && File.Exists(path))
        {
            var folder = Path.GetDirectoryName(path)!;
            var isWeb = Path.GetFileName(path).Equals("web.config", StringComparison.OrdinalIgnoreCase);
            return new Ef6Target(path, isWeb ? Path.Combine(folder, "bin") : folder, isWeb);
        }
        throw new ArgumentException($"Introuvable : {target} (dossier, .exe ou .config attendu).");
    }
}

/// <summary>
/// `loginu-dotnet ef6 install` / `uninstall` : branche l'intercepteur EF6 de Loginu sur une
/// application .NET Framework sans la recompiler. Copie Loginu.EntityFramework6.dll et
/// Loginu.Sql.dll (sans autre dépendance) dans son dossier d'assemblies et déclare
/// l'intercepteur dans son .config (section `entityFramework`), après une sauvegarde.
/// </summary>
internal static class Ef6Installer
{
    public const string InterceptorType = "Loginu.EntityFramework6.LoginuEf6Interceptor, Loginu.EntityFramework6";
    /// <summary>Déclaration de la section, si EF6 est configuré par code : identique pour toutes les versions 6.x.</summary>
    private const string SectionType =
        "System.Data.Entity.Internal.ConfigFile.EntityFrameworkSection, EntityFramework, Version=6.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089";
    /// <summary>Fichiers copiés par Loginu, retirés à la désinstallation (et seulement eux).</summary>
    private const string Marker = "loginu-ef6.txt";
    /// <summary>Repère des versions ≤ 0.2 (Loggy) : ses fichiers sont retirés aussi.</summary>
    private const string LegacyMarker = "loggy-ef6.txt";
    private static readonly string[] Files = ["Loginu.EntityFramework6.dll", "Loginu.Sql.dll"];

    public static IReadOnlyList<string> Install(Ef6Target target, string loginuUrl, string? source, string companions, bool dryRun = false)
    {
        var report = new List<string>();
        var document = File.Exists(target.Config)
            ? XDocument.Load(target.Config, LoadOptions.PreserveWhitespace)
            : new XDocument(new XElement("configuration"));
        var root = document.Root ?? throw new ArgumentException($"{target.Config} : pas de <configuration>.");

        // Déclaration de la section entityFramework (toujours en tête de <configuration>).
        var sections = root.Element("configSections");
        if (sections is null)
        {
            sections = new XElement("configSections");
            root.AddFirst(sections);
        }
        if (!sections.Elements("section").Any(s => (string?)s.Attribute("name") == "entityFramework"))
        {
            sections.Add(new XElement(
                "section",
                new XAttribute("name", "entityFramework"),
                new XAttribute("type", SectionType),
                new XAttribute("requirePermission", "false")));
            report.Add("Section entityFramework déclarée.");
        }

        var ef = root.Element("entityFramework");
        if (ef is null)
        {
            ef = new XElement("entityFramework");
            root.Add(ef);
        }
        var interceptors = ef.Element("interceptors");
        if (interceptors is null)
        {
            interceptors = new XElement("interceptors");
            ef.Add(interceptors);
        }
        Ours(interceptors).Remove();
        var parameters = new XElement("parameters", new XElement("parameter", new XAttribute("value", loginuUrl)));
        if (!string.IsNullOrWhiteSpace(source))
        {
            parameters.Add(new XElement("parameter", new XAttribute("value", source)));
        }
        interceptors.Add(new XElement("interceptor", new XAttribute("type", InterceptorType), parameters));
        report.Add($"Intercepteur déclaré dans {target.Config} → {loginuUrl}{(string.IsNullOrWhiteSpace(source) ? "" : $" ({source})")}.");
        if (dryRun)
        {
            report.Add($"Simulation : rien n'est modifié ({string.Join(", ", Files)} seraient copiés dans {target.Bin}).");
            return report;
        }

        Directory.CreateDirectory(target.Bin);
        // Installation des versions ≤ 0.2 (Loggy.*.dll) : remplacée par celle-ci.
        if (RemoveCopied(target, LegacyMarker) is { Count: > 0 } legacy)
        {
            report.Add($"{string.Join(" et ", legacy)} (ancienne version) retirés de {target.Bin}.");
        }
        foreach (var file in Files)
        {
            var from = Path.Combine(companions, file);
            if (!File.Exists(from))
            {
                throw new FileNotFoundException($"{from} introuvable : réinstallez loginu-dotnet.");
            }
            File.Copy(from, Path.Combine(target.Bin, file), overwrite: true);
        }
        File.WriteAllLines(Path.Combine(target.Bin, Marker), Files);
        report.Add($"{string.Join(" et ", Files)} copiés dans {target.Bin}.");

        var backup = target.Config + ".loginu.bak";
        // Une sauvegarde des versions ≤ 0.2 (`.loggy.bak`) garde déjà le .config d'origine.
        if (File.Exists(target.Config) && !File.Exists(backup) && !File.Exists(target.Config + ".loggy.bak"))
        {
            File.Copy(target.Config, backup);
            report.Add($"Sauvegarde : {backup}.");
        }
        Save(document, target.Config);
        report.Add(target.IsWeb
            ? "Le site redémarre de lui-même (web.config modifié)."
            : "Relancez l'application pour que les requêtes arrivent dans Loginu.");
        return report;
    }

    public static IReadOnlyList<string> Uninstall(Ef6Target target)
    {
        var report = new List<string>();
        if (File.Exists(target.Config))
        {
            var document = XDocument.Load(target.Config, LoadOptions.PreserveWhitespace);
            var interceptors = document.Root?.Element("entityFramework")?.Element("interceptors");
            var ours = interceptors is null ? [] : Ours(interceptors).ToList();
            if (ours.Count > 0)
            {
                ours.ForEach(e => e.Remove());
                if (!interceptors!.Elements().Any())
                {
                    interceptors.Remove();
                }
                Save(document, target.Config);
                report.Add($"Intercepteur retiré de {target.Config}.");
            }
        }
        foreach (var marker in new[] { Marker, LegacyMarker })
        {
            if (RemoveCopied(target, marker) is { Count: > 0 } removed)
            {
                report.Add($"{string.Join(" et ", removed)} retirés de {target.Bin}.");
            }
        }
        if (report.Count == 0)
        {
            report.Add("Rien à retirer : Loginu n'était pas installé.");
        }
        return report;
    }

    /// <summary>Fichiers copiés d'après le repère `marker` : supprimés avec lui, et renvoyés.</summary>
    private static List<string> RemoveCopied(Ef6Target target, string marker)
    {
        var path = Path.Combine(target.Bin, marker);
        if (!File.Exists(path))
        {
            return [];
        }
        var files = File.ReadAllLines(path).Where(f => f.Length > 0).Select(Path.GetFileName).OfType<string>().ToList();
        foreach (var file in files)
        {
            File.Delete(Path.Combine(target.Bin, file));
        }
        File.Delete(path);
        return files;
    }

    /// <summary>Intercepteurs de Loginu, dont celui des versions ≤ 0.2 (`Loggy.EntityFramework6`).</summary>
    private static IEnumerable<XElement> Ours(XElement interceptors) =>
        interceptors.Elements("interceptor").Where(e => (string?)e.Attribute("type") is { } type
            && (type.StartsWith("Loginu.EntityFramework6.", StringComparison.Ordinal)
                || type.StartsWith("Loggy.EntityFramework6.", StringComparison.Ordinal)));

    /// <summary>Enregistre en gardant la mise en forme et l'encodage d'origine (UTF-8 par défaut).</summary>
    private static void Save(XDocument document, string path)
    {
        var settings = new XmlWriterSettings { OmitXmlDeclaration = document.Declaration is null, Indent = !File.Exists(path) };
        using var writer = XmlWriter.Create(path, settings);
        document.Save(writer);
    }
}
