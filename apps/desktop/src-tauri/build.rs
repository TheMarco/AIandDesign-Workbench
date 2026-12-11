fn main() {
    cc::Build::new().file("src/capture.m").file("src/dock-icon.m").flag("-fobjc-arc").compile("workbench_capture");
    println!("cargo:rerun-if-changed=src/capture.m");
    for framework in ["AVFoundation","AudioToolbox","AppKit","Foundation"] {println!("cargo:rustc-link-lib=framework={framework}");}
    println!("cargo:rerun-if-changed=src/dock-icon.m");
    tauri_build::build()
}
