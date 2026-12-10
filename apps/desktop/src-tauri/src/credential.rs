// The renderer requests this dialog but never handles the runtime credential.
use std::ffi::c_void;
use std::process::Command;
type Item = *mut c_void;
#[link(name = "Security", kind = "framework")]
extern "C" {
    fn SecKeychainFindGenericPassword(keychain: Item, service_len: u32, service: *const u8,
        account_len: u32, account: *const u8, length: *mut u32, data: *mut Item, item: *mut Item) -> i32;
    fn SecKeychainAddGenericPassword(keychain: Item, service_len: u32, service: *const u8,
        account_len: u32, account: *const u8, length: u32, data: *const u8, item: *mut Item) -> i32;
    fn SecKeychainItemModifyAttributesAndData(item: Item, attributes: Item, length: u32, data: *const u8) -> i32;
    fn SecKeychainItemDelete(item: Item) -> i32;
}
#[link(name = "CoreFoundation", kind = "framework")]
extern "C" { fn CFRelease(item: Item); }
#[tauri::command]
pub async fn configure_lm_token() -> Result<bool,String> {
    tauri::async_runtime::spawn_blocking(|| {
        let reply=Command::new("/usr/bin/osascript").args(["-e",
            "text returned of (display dialog \"Enter the token for the local LM Studio server. Leave it empty to remove the saved token.\" with title \"Local AI Workbench\" default answer \"\" with hidden answer buttons {\"Cancel\", \"Save\"} default button \"Save\")"]).output().map_err(|e|e.to_string())?;
        if !reply.status.success() {return Err("Credential dialog closed.".to_string())}
        let data=reply.stdout.strip_suffix(b"\n").unwrap_or(&reply.stdout);
        let service=b"studio.localai.workbench.lmstudio";let account=b"local";
        let null=std::ptr::null_mut();let mut item:Item=null;
        unsafe {
            let found=SecKeychainFindGenericPassword(null,service.len() as u32,service.as_ptr(),account.len() as u32,account.as_ptr(),std::ptr::null_mut(),std::ptr::null_mut(),&mut item);
            let status=if found==0 {
                let result=if data.is_empty(){SecKeychainItemDelete(item)}else{SecKeychainItemModifyAttributesAndData(item,null,data.len() as u32,data.as_ptr())};
                CFRelease(item);result
            } else if found == -25300 {
                if data.is_empty(){0}else{SecKeychainAddGenericPassword(null,service.len() as u32,service.as_ptr(),account.len() as u32,account.as_ptr(),data.len() as u32,data.as_ptr(),std::ptr::null_mut())}
            } else {found};
            if status!=0 { return Err(format!("Keychain returned OSStatus {}",status)) }
        }
        Ok(!data.is_empty())
    }).await.map_err(|e|e.to_string())?
}
