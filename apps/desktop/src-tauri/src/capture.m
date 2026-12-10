#import <AVFoundation/AVFoundation.h>
#import <AppKit/AppKit.h>
#include <unistd.h>

static AVAudioRecorder *recorder;
static NSString *activeTurn;
static BOOL interrupted;

static void discard(void) {
    [recorder stop];
    [recorder deleteRecording];
    recorder = nil;
    activeTurn = nil;
}
static void interrupt(NSNotification *unused) {
    @synchronized ([AVAudioRecorder class]) {
        if (activeTurn) { interrupted = YES; discard(); }
    }
}
static id sleepObserver;
static id wakeObserver;
void wb_power_listen(int serviceInput) {
    NSNotificationCenter *center = [[NSWorkspace sharedWorkspace] notificationCenter];
    sleepObserver = [center addObserverForName:NSWorkspaceWillSleepNotification object:nil queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *n) {
        interrupt(n);
        (void)write(serviceInput, "sleep\n", 6);
    }];
    wakeObserver = [center addObserverForName:NSWorkspaceDidWakeNotification object:nil queue:[NSOperationQueue mainQueue] usingBlock:^(NSNotification *n) {
        (void)write(serviceInput, "wake\n", 5);
    }];
}
void wb_power_stop(void) {
    NSNotificationCenter *center = [[NSWorkspace sharedWorkspace] notificationCenter];
    if (sleepObserver) [center removeObserver:sleepObserver];
    if (wakeObserver) [center removeObserver:wakeObserver];
    sleepObserver = nil;
    wakeObserver = nil;
}
int wb_capture_start(const char *turn, const char *file) {
    @autoreleasepool {
        NSString *identifier = [NSString stringWithUTF8String:turn];
        @synchronized ([AVAudioRecorder class]) {
            if (activeTurn) return 1;
            activeTurn = identifier; interrupted = NO;
        }
        static dispatch_once_t once;
        dispatch_once(&once, ^{
            [[NSNotificationCenter defaultCenter] addObserverForName:AVCaptureDeviceWasDisconnectedNotification object:nil queue:nil usingBlock:^(NSNotification *n){ interrupt(n); }];
        });
        AVAuthorizationStatus permission = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
        if (permission == AVAuthorizationStatusNotDetermined) {
            dispatch_semaphore_t wait = dispatch_semaphore_create(0);
            [AVCaptureDevice requestAccessForMediaType:AVMediaTypeAudio completionHandler:^(BOOL granted){dispatch_semaphore_signal(wait);}];
            dispatch_semaphore_wait(wait, dispatch_time(DISPATCH_TIME_NOW, 60LL * NSEC_PER_SEC));
            permission = [AVCaptureDevice authorizationStatusForMediaType:AVMediaTypeAudio];
        }
        @synchronized ([AVAudioRecorder class]) {
            if (![activeTurn isEqual:identifier]) return 3;
            if (permission != AVAuthorizationStatusAuthorized) {discard();return 2;}
            NSURL *url = [NSURL fileURLWithPath:[NSString stringWithUTF8String:file]];
            NSDictionary *settings = @{AVFormatIDKey:@(kAudioFormatLinearPCM), AVSampleRateKey:@16000, AVNumberOfChannelsKey:@1, AVLinearPCMBitDepthKey:@16, AVLinearPCMIsFloatKey:@NO, AVLinearPCMIsBigEndianKey:@NO};
            NSError *error = nil;
            recorder = [[AVAudioRecorder alloc] initWithURL:url settings:settings error:&error];
            if (!recorder || ![recorder recordForDuration:120]) {discard();return 4;}
            return 0;
        }
    }
}
int wb_capture_stop(const char *turn, int save) {
    @autoreleasepool {
        @synchronized ([AVAudioRecorder class]) {
            if (![activeTurn isEqual:[NSString stringWithUTF8String:turn]]) return interrupted ? 3 : 1;
            if (!save) {discard();return 0;}
            if (!recorder) {discard();return 3;}
            [recorder stop]; recorder = nil; activeTurn = nil; return 0;
        }
    }
}
