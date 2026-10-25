using System;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;

/// <summary>
/// Point d'entrée du startup hook (`DOTNET_STARTUP_HOOKS`) : le runtime cherche une classe
/// `StartupHook` hors de tout espace de noms, avec une méthode `Initialize`. Une erreur ici
/// empêcherait l'application de démarrer : tout est protégé.
/// </summary>
internal static class StartupHook
{
    public static void Initialize()
    {
        try
        {
            // Les assemblies du hook (Loginu.Sql, Loginu.EntityFramework6) ne sont pas dans les
            // dépendances de l'application : on les charge depuis le dossier du hook.
            AppDomain.CurrentDomain.AssemblyResolve += ResolveFromHookFolder;
            Start();
        }
        catch (Exception e)
        {
            Console.Error.WriteLine($"[loginu] Capture SQL désactivée : {e.Message}");
        }
    }

    /// <summary>À part, pour que les types de Loginu.Sql ne soient chargés qu'une fois la résolution en place.</summary>
    [MethodImpl(MethodImplOptions.NoInlining)]
    private static void Start() => Loginu.StartupHook.SqlCapture.Start();

    private static Assembly? ResolveFromHookFolder(object? sender, ResolveEventArgs args)
    {
        var name = new AssemblyName(args.Name).Name;
        if (name == null || !name.StartsWith("Loginu.", StringComparison.Ordinal))
        {
            return null;
        }
        var folder = Path.GetDirectoryName(typeof(StartupHook).Assembly.Location);
        var path = folder == null ? null : Path.Combine(folder, name + ".dll");
        return path != null && File.Exists(path) ? Assembly.LoadFrom(path) : null;
    }
}
