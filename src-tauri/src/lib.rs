mod storage;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    .invoke_handler(tauri::generate_handler![
      storage::storage_all,
      storage::storage_save_invoice,
      storage::storage_create_receipt,
      storage::storage_delete_invoice,
      storage::storage_delete_receipt,
      storage::storage_save_defaults,
      storage::storage_read_setting,
      storage::storage_save_setting,
      storage::storage_replace_all,
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      let database = app.path().app_data_dir()?.join("invoice-maker.db");
      app.manage(storage::Storage::open(&database)?);
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
