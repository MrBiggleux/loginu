using System.Text.Json;
using System.Xml.Linq;

namespace Loginu.Profiler.Tests;

/// <summary>`run`, `env` et `ef6` : cibles, variables, sortie console, installation EF6.</summary>
public sealed class CompanionCommandsTests : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("loginu-tests-").FullName;

    private string Write(string relative, string content = "")
    {
        var path = Path.Combine(_dir, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, content);
        return path;
    }

    [Fact]
    public void Lance_une_dll_un_projet_ou_un_executable()
    {
        var dll = LaunchTarget.Resolve(Write("out/Acme.Api.dll"), ["--port", "5000"]);
        Assert.Equal("dotnet", dll.FileName);
        Assert.Equal([Path.Combine(_dir, "out", "Acme.Api.dll"), "--port", "5000"], dll.Arguments);
        Assert.Equal("Acme.Api", dll.Name);

        Write("src/Acme.Worker/Acme.Worker.csproj", "<Project />");
        var project = LaunchTarget.Resolve(Path.Combine(_dir, "src", "Acme.Worker"), []);
        Assert.True(project.IsProject);
        Assert.Equal(["run", "--project", Path.Combine(_dir, "src", "Acme.Worker", "Acme.Worker.csproj"), "--"], project.Arguments);

        var exe = LaunchTarget.Resolve(Write("bin/Acme.Tool.exe"), []);
        Assert.Equal(Path.Combine(_dir, "bin", "Acme.Tool.exe"), exe.FileName);
        Assert.Throws<ArgumentException>(() => LaunchTarget.Resolve(Path.Combine(_dir, "absent.dll"), []));
    }

    [Fact]
    public void Ecrit_les_variables_pour_chaque_shell()
    {
        var variables = new SortedDictionary<string, string>(StringComparer.Ordinal)
        {
            ["DOTNET_STARTUP_HOOKS"] = @"C:\Loginu\hook\Loginu.StartupHook.dll",
            ["LOGINU_URL"] = "http://localhost:5341",
        };
        Assert.Contains("$env:LOGINU_URL = \"http://localhost:5341\"", LoginuEnvironment.Format(variables, "powershell"), StringComparison.Ordinal);
        Assert.Contains("set LOGINU_URL=http://localhost:5341", LoginuEnvironment.Format(variables, "cmd"), StringComparison.Ordinal);
        Assert.Contains("export LOGINU_URL='http://localhost:5341'", LoginuEnvironment.Format(variables, "bash"), StringComparison.Ordinal);
        var json = JsonDocument.Parse(LoginuEnvironment.Format(variables, "json")).RootElement;
        Assert.Equal(@"C:\Loginu\hook\Loginu.StartupHook.dll", json.GetProperty("DOTNET_STARTUP_HOOKS").GetString());
        var launch = LoginuEnvironment.Format(variables, "launchSettings");
        Assert.StartsWith("\"environmentVariables\": {", launch, StringComparison.Ordinal);
    }

    [Fact]
    public void Regroupe_la_sortie_console_en_messages()
    {
        var forwarder = new ConsoleForwarder(new NullSink(), TextWriter.Null);
        forwarder.Add("info: Microsoft.Hosting.Lifetime[14]", "stdout");
        forwarder.Add("      Now listening on: http://localhost:5000", "stdout");
        forwarder.Add("Unhandled exception. System.InvalidOperationException: boom", "stderr");
        forwarder.Add("   at Acme.Program.Main()", "stderr");
        forwarder.Add("", "stdout");

        var events = forwarder.Take(all: true).Select(l => JsonDocument.Parse(l).RootElement).ToList();
        Assert.Equal(2, events.Count);
        Assert.Equal("INFO", events[0].GetProperty("level").GetString());
        Assert.Equal("Microsoft.Hosting.Lifetime[14]", events[0].GetProperty("logger").GetString());
        Assert.Equal("Now listening on: http://localhost:5000", events[0].GetProperty("message").GetString());
        Assert.Equal("ERROR", events[1].GetProperty("level").GetString());
        Assert.Equal("Unhandled exception. System.InvalidOperationException: boom\nat Acme.Program.Main()", events[1].GetProperty("message").GetString());
    }

    [Fact]
    public void Installe_puis_retire_l_intercepteur_ef6_d_un_site()
    {
        var companions = Path.Combine(_dir, "companions");
        Write("companions/Loginu.EntityFramework6.dll", "ef6");
        Write("companions/Loginu.Sql.dll", "sql");
        var original = """
            <?xml version="1.0" encoding="utf-8"?>
            <configuration>
              <configSections>
                <section name="entityFramework" type="System.Data.Entity.Internal.ConfigFile.EntityFrameworkSection, EntityFramework, Version=6.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089" requirePermission="false" />
              </configSections>
              <entityFramework>
                <providers>
                  <provider invariantName="System.Data.SqlClient" type="System.Data.Entity.SqlServer.SqlProviderServices, EntityFramework.SqlServer" />
                </providers>
              </entityFramework>
            </configuration>
            """;
        var config = Write("site/web.config", original);
        Write("site/bin/Acme.Web.dll");
        var target = Ef6Target.Resolve(Path.Combine(_dir, "site"));
        Assert.True(target.IsWeb);
        Assert.Equal(Path.Combine(_dir, "site", "bin"), target.Bin);

        Ef6Installer.Install(target, "http://localhost:5341", "sql-acme", companions);
        // Deux installations : un seul intercepteur.
        Ef6Installer.Install(target, "http://localhost:5341", "sql-acme", companions);

        var root = XDocument.Load(config).Root!;
        Assert.Single(root.Element("configSections")!.Elements("section"));
        var interceptor = Assert.Single(root.Element("entityFramework")!.Element("interceptors")!.Elements("interceptor"));
        Assert.Equal(Ef6Installer.InterceptorType, (string?)interceptor.Attribute("type"));
        Assert.Equal(["http://localhost:5341", "sql-acme"], interceptor.Descendants("parameter").Select(p => (string?)p.Attribute("value")));
        Assert.NotNull(root.Element("entityFramework")!.Element("providers"));
        Assert.Equal("ef6", File.ReadAllText(Path.Combine(_dir, "site", "bin", "Loginu.EntityFramework6.dll")));
        Assert.Equal(original, File.ReadAllText(config + ".loginu.bak"));

        Ef6Installer.Uninstall(target);
        root = XDocument.Load(config).Root!;
        Assert.Null(root.Element("entityFramework")!.Element("interceptors"));
        Assert.False(File.Exists(Path.Combine(_dir, "site", "bin", "Loginu.Sql.dll")));
        Assert.True(File.Exists(Path.Combine(_dir, "site", "bin", "Acme.Web.dll")));
    }

    [Fact]
    public void Declare_la_section_ef6_d_une_application_configuree_par_code()
    {
        var companions = Path.Combine(_dir, "companions");
        Write("companions/Loginu.EntityFramework6.dll");
        Write("companions/Loginu.Sql.dll");
        Write("app/Acme.Desktop.exe");
        var target = Ef6Target.Resolve(Path.Combine(_dir, "app"));
        Assert.Equal(Path.Combine(_dir, "app", "Acme.Desktop.exe.config"), target.Config);

        var dryRun = Ef6Installer.Install(target, "http://srv:5341", null, companions, dryRun: true);
        Assert.Contains(dryRun, l => l.StartsWith("Simulation", StringComparison.Ordinal));
        Assert.False(File.Exists(target.Config));

        Ef6Installer.Install(target, "http://srv:5341", null, companions);
        var root = XDocument.Load(target.Config).Root!;
        Assert.Equal("configSections", root.Elements().First().Name.LocalName);
        Assert.Equal("entityFramework", (string?)root.Element("configSections")!.Element("section")!.Attribute("name"));
        Assert.Equal("http://srv:5341", (string?)root.Descendants("parameter").Single().Attribute("value"));
    }

    [Fact]
    public void Remplace_l_intercepteur_installe_par_loggy()
    {
        var companions = Path.Combine(_dir, "companions");
        Write("companions/Loginu.EntityFramework6.dll", "ef6");
        Write("companions/Loginu.Sql.dll");
        // Installation des versions ≤ 0.2 : DLL Loggy.*, repère et sauvegarde à l'ancien nom.
        var original = "<configuration />";
        var config = Write("app/Acme.exe.config", """
            <configuration>
              <entityFramework>
                <interceptors>
                  <interceptor type="Loggy.EntityFramework6.LoggyEf6Interceptor, Loggy.EntityFramework6" />
                </interceptors>
              </entityFramework>
            </configuration>
            """);
        Write("app/Acme.exe.config.loggy.bak", original);
        Write("app/Loggy.EntityFramework6.dll");
        Write("app/Loggy.Sql.dll");
        Write("app/loggy-ef6.txt", "Loggy.EntityFramework6.dll\nLoggy.Sql.dll\n");
        var target = Ef6Target.Resolve(config);

        Ef6Installer.Install(target, "http://localhost:5341", null, companions);
        var interceptor = Assert.Single(XDocument.Load(config).Descendants("interceptor"));
        Assert.Equal(Ef6Installer.InterceptorType, (string?)interceptor.Attribute("type"));
        Assert.False(File.Exists(Path.Combine(_dir, "app", "Loggy.Sql.dll")));
        Assert.False(File.Exists(Path.Combine(_dir, "app", "loggy-ef6.txt")));
        Assert.True(File.Exists(Path.Combine(_dir, "app", "Loginu.Sql.dll")));
        // Le .config d'origine reste dans l'ancienne sauvegarde.
        Assert.False(File.Exists(config + ".loginu.bak"));

        Ef6Installer.Uninstall(target);
        Assert.Empty(XDocument.Load(config).Descendants("interceptor"));
        Assert.False(File.Exists(Path.Combine(_dir, "app", "Loginu.Sql.dll")));
    }

    public void Dispose() => Directory.Delete(_dir, recursive: true);

    private sealed class NullSink : ISink
    {
        public Task SendAsync(IReadOnlyList<string> lines, CancellationToken cancellationToken) => Task.CompletedTask;

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }
}
