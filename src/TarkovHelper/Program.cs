using System;
using System.IO;
using System.Threading;
using System.Windows;

namespace TarkovHelper;

internal static class Program
{
    private const string MutexName = "TarkovHelper-Trio_SingleInstance";
    private const string ShowEventName = "TarkovHelper-Trio_ShowWindow";

    [STAThread]
    private static int Main()
    {
        // Installer hooks must run before WPF, single-instance checks and profile access.
        Velopack.VelopackApp.Build().SetAutoApplyOnStartup(false).Run();
        using var instance = new Mutex(true, MutexName, out bool first);
        if (!first)
        {
            if (EventWaitHandle.TryOpenExisting(ShowEventName, out var signal))
            {
                using (signal) signal.Set();
            }
            return 0;
        }

        Directory.CreateDirectory(AppPaths.DataDir);
        Directory.CreateDirectory(AppPaths.CacheDir);
        var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
        app.DispatcherUnhandledException += (_, e) =>
        {
            Log.Write($"未处理的异常：{e.Exception}");
            MessageBox.Show(e.Exception.Message, "塔科夫助手出错了", MessageBoxButton.OK, MessageBoxImage.Error);
            e.Handled = true;
        };

        var window = new MainWindow();
        using var show = new EventWaitHandle(false, EventResetMode.AutoReset, ShowEventName);
        var listener = ThreadPool.RegisterWaitForSingleObject(show, (_, _) =>
            app.Dispatcher.BeginInvoke(new Action(window.BringToFront)), null, Timeout.Infinite, false);
        try
        {
            return app.Run(window);
        }
        finally
        {
            listener.Unregister(null);
        }
    }
}
