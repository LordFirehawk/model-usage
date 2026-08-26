using System.Windows;
using System.Windows.Media;
using MediaColor = System.Windows.Media.Color;
using MediaColorConverter = System.Windows.Media.ColorConverter;
using WpfPoint = System.Windows.Point;

namespace ModelUsage.WindowsClient;

public sealed class RainbowProgress : FrameworkElement
{
    public static readonly DependencyProperty ValueProperty = DependencyProperty.Register(
        nameof(Value),
        typeof(double),
        typeof(RainbowProgress),
        new FrameworkPropertyMetadata(0d, FrameworkPropertyMetadataOptions.AffectsRender));

    public double Value
    {
        get => (double)GetValue(ValueProperty);
        set => SetValue(ValueProperty, value);
    }

    protected override System.Windows.Size MeasureOverride(System.Windows.Size availableSize) =>
        new(double.IsInfinity(availableSize.Width) ? 300 : availableSize.Width, 8);

    protected override void OnRender(DrawingContext drawingContext)
    {
        base.OnRender(drawingContext);
        var width = ActualWidth;
        var height = ActualHeight;
        if (width <= 0 || height <= 0) return;

        var radius = height / 2;
        drawingContext.DrawRoundedRectangle(
            new SolidColorBrush(MediaColor.FromArgb(31, 255, 255, 255)),
            null,
            new Rect(0, 0, width, height),
            radius,
            radius);

        var fraction = Math.Clamp(Value, 0, 100) / 100d;
        var reveal = width * fraction;
        if (reveal <= 0) return;

        var gradient = new LinearGradientBrush
        {
            MappingMode = BrushMappingMode.Absolute,
            StartPoint = new WpfPoint(0, 0),
            EndPoint = new WpfPoint(width, 0),
        };
        AddStop(gradient, "#ef4444", 0.00);
        AddStop(gradient, "#ef4444", 0.18);
        AddStop(gradient, "#f97316", 0.22);
        AddStop(gradient, "#f97316", 0.38);
        AddStop(gradient, "#eab308", 0.42);
        AddStop(gradient, "#eab308", 0.58);
        AddStop(gradient, "#10b981", 0.62);
        AddStop(gradient, "#10b981", 0.78);
        AddStop(gradient, "#3b82f6", 0.82);
        AddStop(gradient, "#3b82f6", 1.00);
        gradient.Freeze();

        drawingContext.PushClip(new RectangleGeometry(
            new Rect(0, 0, reveal, height), radius, radius));
        drawingContext.DrawRoundedRectangle(
            gradient,
            null,
            new Rect(0, 0, width, height),
            radius,
            radius);
        drawingContext.Pop();
    }

    private static void AddStop(GradientBrush brush, string color, double offset) =>
        brush.GradientStops.Add(new GradientStop(
            (MediaColor)MediaColorConverter.ConvertFromString(color), offset));
}
