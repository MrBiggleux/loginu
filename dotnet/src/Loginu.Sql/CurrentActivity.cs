using System;
using System.Linq;
using System.Reflection;

namespace Loginu.Sql
{
    /// <summary>
    /// Activité en cours (`System.Diagnostics.Activity.Current`, OpenTelemetry) lue par
    /// réflexion : Loginu.Sql ne dépend pas de System.Diagnostics.DiagnosticSource, qu'une
    /// application .NET Framework n'a pas toujours. Sous .NET, l'assembly est toujours là ;
    /// ailleurs, elle est prise en compte dès que l'application la charge.
    /// </summary>
    internal static class CurrentActivity
    {
        private const string AssemblyName = "System.Diagnostics.DiagnosticSource";
        private static PropertyInfo? _current;
        private static PropertyInfo? _id;

        static CurrentActivity()
        {
            var loaded = AppDomain.CurrentDomain.GetAssemblies().FirstOrDefault(a => a.GetName().Name == AssemblyName);
            if (loaded != null)
            {
                Use(loaded);
                return;
            }
            try
            {
                Use(Assembly.Load(new AssemblyName(AssemblyName)));
            }
            catch (Exception e) when (e is System.IO.IOException || e is BadImageFormatException)
            {
                // Pas d'activité (application .NET Framework sans DiagnosticSource) ; elle sera
                // prise en compte si l'application la charge plus tard.
                AppDomain.CurrentDomain.AssemblyLoad += OnAssemblyLoad;
            }
        }

        private static void OnAssemblyLoad(object? sender, AssemblyLoadEventArgs args)
        {
            if (args.LoadedAssembly.GetName().Name == AssemblyName)
            {
                Use(args.LoadedAssembly);
                AppDomain.CurrentDomain.AssemblyLoad -= OnAssemblyLoad;
            }
        }

        private static void Use(Assembly assembly)
        {
            var type = assembly.GetType("System.Diagnostics.Activity");
            _id = type?.GetProperty("Id");
            _current = type?.GetProperty("Current", BindingFlags.Public | BindingFlags.Static);
        }

        /// <summary>
        /// Identifiants W3C (`00-{trace}-{span}-{flags}`) de l'activité en cours ; `false` sans
        /// activité, ou avec un identifiant hiérarchique (ancien format). Sans tuple : pas de
        /// System.ValueTuple à déployer sous .NET Framework 4.6.2.
        /// </summary>
        public static bool TryGetIds(out string traceId, out string spanId)
        {
            traceId = "";
            spanId = "";
            var activity = _current?.GetValue(null);
            if (activity == null || !(_id?.GetValue(activity) is string id))
            {
                return false;
            }
            var parts = id.Split('-');
            if (parts.Length != 4 || parts[1].Length != 32 || parts[2].Length != 16)
            {
                return false;
            }
            traceId = parts[1];
            spanId = parts[2];
            return true;
        }
    }
}
