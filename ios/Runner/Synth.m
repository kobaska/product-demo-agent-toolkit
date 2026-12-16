#import "Synth.h"

// XCTest's own private event types, as WebDriverAgent uses them: the public tap() and press()
// wait for the app to go idle first, which takes 0.7 to 2.3 seconds and can't land on a word.
@interface XCPointerEventPath : NSObject
- (instancetype)initForTouchAtPoint:(CGPoint)point offset:(double)offset;
- (instancetype)initForTextInput;
- (void)moveToPoint:(CGPoint)point atOffset:(double)offset;
- (void)liftUpAtOffset:(double)offset;
- (void)typeText:(NSString *)text
        atOffset:(double)offset
     typingSpeed:(NSUInteger)speed
    shouldRedact:(BOOL)redact;
@end

@interface XCSynthesizedEventRecord : NSObject
- (instancetype)initWithName:(NSString *)name;
- (void)addPointerEventPath:(XCPointerEventPath *)path;
- (BOOL)synthesizeWithError:(NSError **)error;
@end

static NSString *Perform(NSArray<XCPointerEventPath *> * (^make)(Class)) {
  Class pathClass = NSClassFromString(@"XCPointerEventPath");
  Class recordClass = NSClassFromString(@"XCSynthesizedEventRecord");
  if (!pathClass || !recordClass)
    return @"This version of Xcode doesn't have the touch events the toolkit uses.";
  @try {
    XCSynthesizedEventRecord *record = [[recordClass alloc] initWithName:@"product-demo"];
    for (XCPointerEventPath *path in make(pathClass)) [record addPointerEventPath:path];
    NSError *error = nil;
    return [record synthesizeWithError:&error] ? nil : (error.localizedDescription ?: @"It failed.");
  } @catch (NSException *exception) {
    return exception.reason ?: exception.name;
  }
}

// A path for each touch: a second press on the same one is dropped, so a double tap was one tap.
NSString *SynthTouch(NSArray<NSArray<NSArray<NSNumber *> *> *> *strokes) {
  return Perform(^(Class type) {
    CGPoint (^at)(NSArray<NSNumber *> *) = ^(NSArray<NSNumber *> *p) {
      return CGPointMake(p[0].doubleValue, p[1].doubleValue);
    };
    NSMutableArray<XCPointerEventPath *> *paths = [NSMutableArray array];
    for (NSArray<NSArray<NSNumber *> *> *stroke in strokes) {
      XCPointerEventPath *path = [[type alloc] initForTouchAtPoint:at(stroke[0])
                                                            offset:stroke[0][2].doubleValue];
      for (NSUInteger i = 1; i < stroke.count; i++)
        [path moveToPoint:at(stroke[i]) atOffset:stroke[i][2].doubleValue];
      [path liftUpAtOffset:stroke.lastObject[2].doubleValue];
      [paths addObject:path];
    }
    return (NSArray<XCPointerEventPath *> *)paths;
  });
}

NSString *SynthKeys(NSString *text, NSInteger perSecond) {
  return Perform(^(Class type) {
    XCPointerEventPath *path = [[type alloc] initForTextInput];
    [path typeText:text atOffset:0 typingSpeed:perSecond shouldRedact:NO];
    return @[ path ];
  });
}
