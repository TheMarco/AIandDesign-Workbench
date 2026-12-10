fn main() {
    cc::Build::new().file("src/capture.m").flag("-fobjc-arc").compile("workbench_capture");
    println!("cargo:rerun-if-changed=src/capture.m");
    for framework in ["AVFoundation","AudioToolbox","AppKit","Foundation"] {println!("cargo:rustc-link-lib=framework={framework}");}
    tauri_build::build()
}
