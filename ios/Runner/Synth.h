#import <CoreGraphics/CoreGraphics.h>
#import <Foundation/Foundation.h>

// Each stroke is one touch, down to up: points of [x, y, seconds since the first touch].
NSString *_Nullable SynthTouch(NSArray<NSArray<NSArray<NSNumber *> *> *> *_Nonnull strokes);
NSString *_Nullable SynthKeys(NSString *_Nonnull text, NSInteger perSecond);
