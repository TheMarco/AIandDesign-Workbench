#import <AppKit/AppKit.h>

void wb_set_dock_icon(void) {
    NSBundle *bundle = NSBundle.mainBundle;
    NSString *file = [bundle objectForInfoDictionaryKey:@"CFBundleIconFile"];
    if (!file.length) return;
    NSURL *url = [bundle URLForResource:file.stringByDeletingPathExtension
                          withExtension:file.pathExtension.length ? file.pathExtension : @"icns"];
    NSImage *artwork = url ? [[NSImage alloc] initWithContentsOfURL:url] : nil;
    if (!artwork) return;

    NSApplication *app = NSApplication.sharedApplication;
    app.applicationIconImage = artwork;

    // Supply the running tile directly, including when Dock has cached an earlier build.
    NSDockTile *tile = app.dockTile;
    NSImageView *view = [[NSImageView alloc] initWithFrame:(NSRect){NSZeroPoint, tile.size}];
    view.image = artwork;
    view.imageScaling = NSImageScaleProportionallyUpOrDown;
    tile.contentView = view;
    [tile display];
}
