package app.craft.android.preview;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;

import androidx.core.graphics.PathParser;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/** Strict native renderer for a build's icon.json vector data. SVG markup is never parsed. */
final class AppIconDrawable extends Drawable {
    private static final Pattern HEX_COLOR = Pattern.compile("#[0-9A-Fa-f]{6}");

    /** The icon's solid background color; only exposed after the vector data validates. */
    final int backgroundColor;
    private final float viewBoxX;
    private final float viewBoxY;
    private final float viewBoxWidth;
    private final float viewBoxHeight;
    private final List<Shape> shapes;
    private final Paint fillPaint;
    private final Paint strokePaint;
    private int alpha = 255;
    private ColorFilter colorFilter;

    private static final class Shape {
        final Path path;
        final int fillColor;
        final int strokeColor;
        final float strokeWidth;
        final Paint.Cap cap;
        final Paint.Join join;

        Shape(Path path, int fillColor, int strokeColor, float strokeWidth, Paint.Cap cap, Paint.Join join) {
            this.path = path;
            this.fillColor = fillColor;
            this.strokeColor = strokeColor;
            this.strokeWidth = strokeWidth;
            this.cap = cap;
            this.join = join;
        }
    }

    private AppIconDrawable(int backgroundColor, float[] viewBox, List<Shape> shapes) {
        this.backgroundColor = backgroundColor;
        viewBoxX = viewBox[0];
        viewBoxY = viewBox[1];
        viewBoxWidth = viewBox[2];
        viewBoxHeight = viewBox[3];
        this.shapes = shapes;
        fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
        fillPaint.setStyle(Paint.Style.FILL);
        strokePaint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
        strokePaint.setStyle(Paint.Style.STROKE);
    }

    /** Parses icon JSON strictly; malformed data returns null so callers can use their fallback. */
    static AppIconDrawable create(JSONObject icon) {
        if (icon == null) return null;
        try {
            return parse(icon);
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static AppIconDrawable parse(JSONObject icon) {
        Object backgroundValue = icon.opt("background");
        if (!(backgroundValue instanceof String)) return null;
        Integer backgroundColor = parseColor((String) backgroundValue);
        if (backgroundColor == null) return null;

        Object viewBoxValue = icon.opt("viewBox");
        if (!(viewBoxValue instanceof JSONArray)) return null;
        JSONArray viewBoxArray = (JSONArray) viewBoxValue;
        if (viewBoxArray.length() != 4) return null;
        float[] viewBox = new float[4];
        for (int i = 0; i < 4; i++) {
            Double value = finiteNumber(viewBoxArray.opt(i));
            if (value == null) return null;
            viewBox[i] = value.floatValue();
            if (Float.isNaN(viewBox[i]) || Float.isInfinite(viewBox[i])) return null;
        }
        if (viewBox[2] <= 0f || viewBox[3] <= 0f) return null;

        Object pathsValue = icon.opt("paths");
        if (!(pathsValue instanceof JSONArray)) return null;
        JSONArray paths = (JSONArray) pathsValue;
        if (paths.length() == 0) return null;
        List<Shape> shapes = new ArrayList<>(paths.length());
        for (int i = 0; i < paths.length(); i++) {
            Shape shape = parseShape(paths.optJSONObject(i));
            if (shape == null) return null;
            shapes.add(shape);
        }
        return new AppIconDrawable(backgroundColor, viewBox, shapes);
    }

    private static Shape parseShape(JSONObject pathObject) {
        if (pathObject == null) return null;
        Object dataValue = pathObject.opt("data");
        if (!(dataValue instanceof String)) return null;
        String data = ((String) dataValue).trim();
        if (data.isEmpty()) return null;
        Path path;
        try {
            path = PathParser.createPathFromPathData(data);
        } catch (RuntimeException e) {
            return null;
        }
        if (path == null || path.isEmpty()) return null;

        Integer fillBase; // null means no fill
        if (!pathObject.has("fill")) {
            fillBase = Color.BLACK;
        } else {
            Object fillValue = pathObject.opt("fill");
            if (!(fillValue instanceof String)) return null;
            if ("none".equals(fillValue)) {
                fillBase = null;
            } else {
                fillBase = parseColor((String) fillValue);
                if (fillBase == null) return null;
            }
        }

        int strokeBase = 0;
        if (pathObject.has("stroke")) {
            Object strokeValue = pathObject.opt("stroke");
            if (!(strokeValue instanceof String)) return null;
            if (!"none".equals(strokeValue)) {
                Integer parsed = parseColor((String) strokeValue);
                if (parsed == null) return null;
                strokeBase = parsed;
            }
        }

        float strokeWidth = 1f;
        if (pathObject.has("strokeWidth")) {
            Double value = finiteNumber(pathObject.opt("strokeWidth"));
            if (value == null || value < 0d) return null;
            strokeWidth = value.floatValue();
            if (Float.isNaN(strokeWidth) || Float.isInfinite(strokeWidth)) return null;
        }

        String capName = choice(pathObject, "lineCap", "butt", "butt", "round", "square");
        if (capName == null) return null;
        Paint.Cap cap = "round".equals(capName) ? Paint.Cap.ROUND
                : "square".equals(capName) ? Paint.Cap.SQUARE : Paint.Cap.BUTT;

        String joinName = choice(pathObject, "lineJoin", "miter", "miter", "round", "bevel");
        if (joinName == null) return null;
        Paint.Join join = "round".equals(joinName) ? Paint.Join.ROUND
                : "bevel".equals(joinName) ? Paint.Join.BEVEL : Paint.Join.MITER;

        String fillRuleName = choice(pathObject, "fillRule", "nonzero", "nonzero", "evenodd");
        if (fillRuleName == null) return null;
        path.setFillType("evenodd".equals(fillRuleName) ? Path.FillType.EVEN_ODD : Path.FillType.WINDING);

        Double opacity = unitNumber(pathObject, "opacity");
        Double fillOpacity = unitNumber(pathObject, "fillOpacity");
        Double strokeOpacity = unitNumber(pathObject, "strokeOpacity");
        if (opacity == null || fillOpacity == null || strokeOpacity == null) return null;

        int fillColor = 0;
        if (fillBase != null) {
            int fillAlpha = Math.round(255f * opacity.floatValue() * fillOpacity.floatValue());
            fillColor = (fillBase & 0x00FFFFFF) | (fillAlpha << 24);
        }
        int strokeColor = 0;
        if (strokeBase != 0) {
            int strokeAlpha = Math.round(255f * opacity.floatValue() * strokeOpacity.floatValue());
            strokeColor = (strokeBase & 0x00FFFFFF) | (strokeAlpha << 24);
        }
        return new Shape(path, fillColor, strokeColor, strokeWidth, cap, join);
    }

    private static Integer parseColor(String value) {
        if (value == null || !HEX_COLOR.matcher(value).matches()) return null;
        try {
            return Color.parseColor(value);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    private static Double finiteNumber(Object value) {
        if (!(value instanceof Number)) return null;
        double number = ((Number) value).doubleValue();
        if (Double.isNaN(number) || Double.isInfinite(number)) return null;
        return number;
    }

    private static Double unitNumber(JSONObject object, String key) {
        if (!object.has(key)) return 1d;
        Double value = finiteNumber(object.opt(key));
        if (value == null || value < 0d || value > 1d) return null;
        return value;
    }

    private static String choice(JSONObject object, String key, String fallback, String... allowed) {
        if (!object.has(key)) return fallback;
        Object value = object.opt(key);
        if (!(value instanceof String)) return null;
        String text = (String) value;
        for (String candidate : allowed) {
            if (candidate.equals(text)) return text;
        }
        return null;
    }

    @Override
    public void draw(Canvas canvas) {
        Rect bounds = getBounds();
        if (bounds.isEmpty() || shapes.isEmpty()) return;
        float scale = Math.min(bounds.width() / viewBoxWidth, bounds.height() / viewBoxHeight);
        if (!(scale > 0f) || Float.isInfinite(scale)) return;
        float dx = bounds.left + (bounds.width() - viewBoxWidth * scale) / 2f - viewBoxX * scale;
        float dy = bounds.top + (bounds.height() - viewBoxHeight * scale) / 2f - viewBoxY * scale;
        int saved = canvas.save();
        canvas.translate(dx, dy);
        canvas.scale(scale, scale);
        for (Shape shape : shapes) {
            if ((shape.fillColor >>> 24) != 0) {
                configurePaint(fillPaint, shape.fillColor);
                canvas.drawPath(shape.path, fillPaint);
            }
            if ((shape.strokeColor >>> 24) != 0 && shape.strokeWidth > 0f) {
                configurePaint(strokePaint, shape.strokeColor);
                strokePaint.setStrokeWidth(shape.strokeWidth);
                strokePaint.setStrokeCap(shape.cap);
                strokePaint.setStrokeJoin(shape.join);
                canvas.drawPath(shape.path, strokePaint);
            }
        }
        canvas.restoreToCount(saved);
    }

    private void configurePaint(Paint paint, int color) {
        paint.setColor(color);
        if (alpha != 255) {
            paint.setAlpha((Color.alpha(color) * alpha + 127) / 255);
        }
        paint.setColorFilter(colorFilter);
    }

    @Override
    public int getIntrinsicWidth() {
        return Math.max(1, Math.round(viewBoxWidth));
    }

    @Override
    public int getIntrinsicHeight() {
        return Math.max(1, Math.round(viewBoxHeight));
    }

    @Override
    public int getOpacity() {
        return PixelFormat.TRANSLUCENT;
    }

    @Override
    public void setAlpha(int alpha) {
        this.alpha = Math.max(0, Math.min(255, alpha));
        invalidateSelf();
    }

    @Override
    public void setColorFilter(ColorFilter colorFilter) {
        this.colorFilter = colorFilter;
        invalidateSelf();
    }
}
