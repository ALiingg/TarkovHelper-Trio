using System;
using System.IO;

namespace TarkovHelper;

internal static class Log
{
    private static readonly object Gate = new object();

    private static readonly string FilePath = Path.Combine(AppPaths.DataDir, "TarkovHelper.log");

    public static void Write(string message)
    {
        try
        {
            lock (Gate)
            {
                FileInfo fileInfo = new FileInfo(FilePath);
                if (fileInfo.Exists && fileInfo.Length > 1000000)
                {
                    File.Delete(FilePath);
                }
                File.AppendAllText(FilePath, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {message}{Environment.NewLine}");
            }
        }
        catch (IOException)
        {
        }
    }
}
