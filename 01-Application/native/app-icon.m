// Renders the app icon set from the original RS mark (public/brand/reschuhe-rs.svg).
// The mark is drawn unchanged on a Material Paper tile; no new mark is generated.
#import <AppKit/AppKit.h>

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    if (argc != 3) { fprintf(stderr, "Usage: app-icon <mark.svg> <output.iconset>\n"); return 2; }
    NSImage *mark = [[NSImage alloc] initWithContentsOfFile:@(argv[1])];
    if (!mark || mark.size.width <= 0) { fprintf(stderr, "Cannot read mark\n"); return 1; }
    NSString *output = @(argv[2]);
    [NSFileManager.defaultManager createDirectoryAtPath:output withIntermediateDirectories:YES attributes:nil error:nil];
    NSArray<NSNumber *> *sizes = @[@16, @32, @128, @256, @512];
    for (NSNumber *base in sizes) {
      for (int scale = 1; scale <= 2; scale++) {
        NSInteger pixels = base.integerValue * scale;
        NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL pixelsWide:pixels pixelsHigh:pixels
          bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSCalibratedRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
        rep = [rep bitmapImageRepByRetaggingWithColorSpace:NSColorSpace.sRGBColorSpace];
        NSGraphicsContext *context = [NSGraphicsContext graphicsContextWithBitmapImageRep:rep];
        [NSGraphicsContext saveGraphicsState];
        NSGraphicsContext.currentContext = context;
        context.imageInterpolation = NSImageInterpolationHigh;
        CGFloat unit = pixels / 1024.0;
        // macOS icon grid: 824 pt tile on a 1024 pt canvas, continuous-style corner radius.
        NSRect tile = NSMakeRect(100 * unit, 100 * unit, 824 * unit, 824 * unit);
        NSBezierPath *shape = [NSBezierPath bezierPathWithRoundedRect:tile xRadius:185 * unit yRadius:185 * unit];
        NSShadow *shadow = [NSShadow new];
        shadow.shadowOffset = NSMakeSize(0, -10 * unit);
        shadow.shadowBlurRadius = 20 * unit;
        shadow.shadowColor = [NSColor colorWithSRGBRed:0x06/255.0 green:0x4E/255.0 blue:0x3B/255.0 alpha:0.22];
        [NSGraphicsContext saveGraphicsState];
        [shadow set];
        [[NSColor colorWithSRGBRed:0xF6/255.0 green:0xF5/255.0 blue:0xEF/255.0 alpha:1] setFill]; // Material Paper
        [shape fill];
        [NSGraphicsContext restoreGraphicsState];
        [[NSColor colorWithSRGBRed:0xD7/255.0 green:0xE4/255.0 blue:0xE0/255.0 alpha:1] setStroke]; // Emerald 100
        shape.lineWidth = MAX(1, 4 * unit);
        [shape stroke];
        NSRect markRect = NSInsetRect(tile, 24 * unit, 24 * unit); // the SVG carries its own margin around the circle
        [mark drawInRect:markRect fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1];
        [NSGraphicsContext restoreGraphicsState];
        NSString *name = scale == 1 ? [NSString stringWithFormat:@"icon_%@x%@.png", base, base]
                                    : [NSString stringWithFormat:@"icon_%@x%@@2x.png", base, base];
        NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        if (![png writeToFile:[output stringByAppendingPathComponent:name] atomically:YES]) { fprintf(stderr, "Cannot write icon\n"); return 1; }
      }
    }
  }
  return 0;
}
