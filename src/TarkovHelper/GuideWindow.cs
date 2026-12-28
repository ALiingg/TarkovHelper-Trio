using System.Drawing;
using System.Windows;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace TarkovHelper;

internal sealed class GuideWindow : Window
{
    private readonly WebView2 _web = new WebView2();

    private readonly CoreWebView2Environment _env;

    private string? _pending;

    public GuideWindow(CoreWebView2Environment env)
    {
        _env = env;
        base.Title = "攻略";
        base.Width = 1100.0;
        base.Height = 860.0;
        base.Background = new SolidColorBrush(System.Windows.Media.Color.FromRgb(10, 11, 14));
        base.Content = _web;
        _web.DefaultBackgroundColor = System.Drawing.Color.FromArgb(10, 11, 14);
        base.SourceInitialized += delegate
        {
            MainWindow.EnableDarkTitleBar(this);
        };
        base.Loaded += async delegate
        {
            await _web.EnsureCoreWebView2Async(_env);
            _web.CoreWebView2.DocumentTitleChanged += delegate
            {
                base.Title = "攻略 - " + _web.CoreWebView2.DocumentTitle;
            };
            _web.CoreWebView2.NewWindowRequested += delegate (object? obj, CoreWebView2NewWindowRequestedEventArgs e)
            {
                e.Handled = true;
                _web.CoreWebView2.Navigate(e.Uri);
            };
            if (_pending != null)
            {
                _web.CoreWebView2.Navigate(_pending);
            }
            _pending = null;
        };
    }

    public void Open(string url)
    {
        if (_web.CoreWebView2 == null)
        {
            _pending = url;
        }
        else
        {
            _web.CoreWebView2.Navigate(url);
        }
        if (!base.IsVisible)
        {
            Show();
        }
        if (base.WindowState == WindowState.Minimized)
        {
            base.WindowState = WindowState.Normal;
        }
        Activate();
    }
}
