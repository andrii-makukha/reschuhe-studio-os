#import <Foundation/Foundation.h>
#import <ImageIO/ImageIO.h>
#import <CoreGraphics/CoreGraphics.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <sys/resource.h>
#import <arpa/inet.h>

int main(void) {
    @autoreleasepool {
        struct rlimit cpu = {15, 16};
        setrlimit(RLIMIT_CPU, &cpu);
        NSData *bytes = [[NSFileHandle fileHandleWithStandardInput] readDataToEndOfFile];
        if (!bytes.length || bytes.length > 20 * 1024 * 1024) return 1;
        NSDictionary *options = @{
            (__bridge NSString *)kCGImageSourceShouldCache: @NO,
            (__bridge NSString *)kCGImageSourceAllowableTypes: @[UTTypeHEIC.identifier, UTTypeHEIF.identifier]
        };
        CGImageSourceRef source = CGImageSourceCreateWithData((__bridge CFDataRef)bytes, (__bridge CFDictionaryRef)options);
        if (!source || CGImageSourceGetCount(source) != 1 || CGImageSourceGetStatus(source) != kCGImageStatusComplete) return 1;
        size_t index = CGImageSourceGetPrimaryImageIndex(source);
        NSDictionary *properties = CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source, index, NULL));
        uint64_t width = [properties[(__bridge NSString *)kCGImagePropertyPixelWidth] unsignedLongLongValue];
        uint64_t height = [properties[(__bridge NSString *)kCGImagePropertyPixelHeight] unsignedLongLongValue];
        if (!width || !height || width > 50000000 / height) return 1;
        NSMutableDictionary *thumbnail = [@{
            (__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways: @YES,
            (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform: @YES,
            (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize: @2400,
        } mutableCopy];
        if (@available(macOS 14.0, *)) thumbnail[(__bridge NSString *)kCGImageSourceDecodeRequest] = (__bridge NSString *)kCGImageSourceDecodeToSDR;
        CGImageRef image = CGImageSourceCreateThumbnailAtIndex(source, index, (__bridge CFDictionaryRef)thumbnail);
        if (!image || CGImageSourceGetStatusAtIndex(source, index) != kCGImageStatusComplete) return 1;
        size_t w = CGImageGetWidth(image), h = CGImageGetHeight(image);
        if (!w || !h || w > 2400 || h > 2400) return 1;
        CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
        CGContextRef bitmap = CGBitmapContextCreate(NULL, w, h, 8, w * 4, space, (CGBitmapInfo)(kCGImageAlphaNoneSkipLast | kCGBitmapByteOrder32Big));
        if (!bitmap) return 1;
        CGRect rect = CGRectMake(0, 0, w, h);
        CGContextSetRGBFillColor(bitmap, 1, 1, 1, 1);
        CGContextFillRect(bitmap, rect);
        CGContextDrawImage(bitmap, rect, image);
        // Send only the oriented sRGB pixels through the private pipe. No EXIF container is ever forwarded.
        size_t stride = CGBitmapContextGetBytesPerRow(bitmap);
        uint8_t *pixels = CGBitmapContextGetData(bitmap);
        if (!pixels || stride != w * 4) return 1;
        uint32_t dimensions[2] = { htonl((uint32_t)w), htonl((uint32_t)h) };
        for (size_t i = 3; i < stride * h; i += 4) pixels[i] = 255;
        NSFileHandle *output = [NSFileHandle fileHandleWithStandardOutput];
        [output writeData:[NSData dataWithBytes:dimensions length:sizeof(dimensions)]];
        [output writeData:[NSData dataWithBytesNoCopy:pixels length:stride * h freeWhenDone:NO]];
        CGContextRelease(bitmap); CGColorSpaceRelease(space);
        CGImageRelease(image); CFRelease(source);
        return 0;
    }
}
