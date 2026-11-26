use rusqlite::{Connection, OptionalExtension};
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Mutex;

/// Monetary bound shared with the TypeScript layer (`checkedCents`).
const MAX_CENTS: i64 = 100_000_000_000;

/// SQLite-backed document storage behind a mutex: every command runs one
/// transaction on the single connection, mirroring the IndexedDB semantics.
pub struct Storage(Mutex<Connection>);

impl Storage {
  pub fn open(path: &Path) -> Result<Self, String> {
    if let Some(parent) = path.parent() {
      std::fs::create_dir_all(parent)
        .map_err(|error| format!("Cannot create the application data folder: {error}"))?;
    }
    let connection = Connection::open(path).map_err(db_error)?;
    init(&connection)?;
    Ok(Storage(Mutex::new(connection)))
  }

  #[cfg(test)]
  pub fn in_memory() -> Result<Self, String> {
    let connection = Connection::open_in_memory().map_err(db_error)?;
    init(&connection)?;
    Ok(Storage(Mutex::new(connection)))
  }

  fn lock(&self) -> Result<std::sync::MutexGuard<'_, Connection>, String> {
    self.0.lock().map_err(|_| "The local database is not available. Restart the app.".to_owned())
  }
}

fn init(connection: &Connection) -> Result<(), String> {
  connection.pragma_update(None, "journal_mode", "WAL").map_err(db_error)?;
  connection.pragma_update(None, "foreign_keys", "ON").map_err(db_error)?;
  connection
    .execute_batch(
      "CREATE TABLE IF NOT EXISTS invoices (
         id TEXT PRIMARY KEY,
         number TEXT NOT NULL UNIQUE,
         updated_at TEXT NOT NULL,
         data TEXT NOT NULL
       );
       CREATE TABLE IF NOT EXISTS receipts (
         id TEXT PRIMARY KEY,
         number TEXT NOT NULL UNIQUE,
         invoice_id TEXT NOT NULL REFERENCES invoices(id),
         amount INTEGER NOT NULL,
         created_at TEXT NOT NULL,
         data TEXT NOT NULL
       );
       CREATE INDEX IF NOT EXISTS receipts_invoice_id ON receipts(invoice_id);
       CREATE TABLE IF NOT EXISTS settings (
         key TEXT PRIMARY KEY,
         data TEXT NOT NULL
       );",
    )
    .map_err(db_error)
}

fn db_error(error: rusqlite::Error) -> String {
  format!("The local database failed: {error}")
}

fn text_field<'a>(record: &'a Value, key: &str) -> Result<&'a str, String> {
  record
    .get(key)
    .and_then(Value::as_str)
    .ok_or_else(|| format!("The record is missing its \"{key}\" field."))
}

fn integer_field(record: &Value, key: &str) -> Result<i64, String> {
  record
    .get(key)
    .and_then(Value::as_i64)
    .ok_or_else(|| format!("The record is missing its \"{key}\" field."))
}

fn rows_json(connection: &Connection, sql: &str) -> Result<Vec<Value>, String> {
  let mut statement = connection.prepare(sql).map_err(db_error)?;
  let rows = statement
    .query_map([], |row| row.get::<_, String>(0))
    .map_err(db_error)?
    .collect::<Result<Vec<String>, _>>()
    .map_err(db_error)?;
  rows
    .iter()
    .map(|data| serde_json::from_str(data).map_err(|error| format!("A stored record is corrupted: {error}")))
    .collect()
}

pub fn all(connection: &Connection) -> Result<Value, String> {
  let invoices = rows_json(connection, "SELECT data FROM invoices ORDER BY number")?;
  let receipts = rows_json(connection, "SELECT data FROM receipts ORDER BY number")?;
  let defaults: Option<String> = connection
    .query_row("SELECT data FROM settings WHERE key = 'defaults'", [], |row| row.get(0))
    .optional()
    .map_err(db_error)?;
  let defaults = match defaults {
    Some(data) => serde_json::from_str(&data).map_err(|error| format!("Stored defaults are corrupted: {error}"))?,
    None => Value::Null,
  };
  Ok(json!({ "version": 1, "invoices": invoices, "receipts": receipts, "defaults": defaults }))
}

pub fn save_invoice(
  connection: &mut Connection,
  record: &Value,
  expected_updated_at: Option<&str>,
  total_cents: i64,
) -> Result<(), String> {
  let id = text_field(record, "id")?;
  let number = text_field(record, "number")?;
  let updated_at = text_field(record, "updatedAt")?;
  let transaction = connection.transaction().map_err(db_error)?;
  let existing: Option<String> = transaction
    .query_row("SELECT updated_at FROM invoices WHERE id = ?1", [id], |row| row.get(0))
    .optional()
    .map_err(db_error)?;
  match (expected_updated_at, &existing) {
    (Some(_), None) => return Err("This invoice no longer exists. Reload the list.".to_owned()),
    (Some(expected), Some(current)) if expected != current => {
      return Err("This invoice changed in another tab. Reload before saving.".to_owned());
    }
    _ => {}
  }
  let duplicate: Option<String> = transaction
    .query_row("SELECT id FROM invoices WHERE number = ?1 AND id <> ?2", [number, id], |row| row.get(0))
    .optional()
    .map_err(db_error)?;
  if duplicate.is_some() {
    return Err("That invoice number is already in use.".to_owned());
  }
  let paid: i64 = transaction
    .query_row("SELECT COALESCE(SUM(amount), 0) FROM receipts WHERE invoice_id = ?1", [id], |row| row.get(0))
    .map_err(db_error)?;
  if (total_cents - paid).abs() > MAX_CENTS {
    return Err("Balance is outside the supported monetary range.".to_owned());
  }
  let data = record.to_string();
  if existing.is_some() {
    transaction
      .execute(
        "UPDATE invoices SET number = ?2, updated_at = ?3, data = ?4 WHERE id = ?1",
        [id, number, updated_at, &data],
      )
      .map_err(db_error)?;
  } else {
    transaction
      .execute(
        "INSERT INTO invoices (id, number, updated_at, data) VALUES (?1, ?2, ?3, ?4)",
        [id, number, updated_at, &data],
      )
      .map_err(db_error)?;
  }
  transaction.commit().map_err(db_error)
}

pub fn create_receipt(
  connection: &mut Connection,
  receipt: &Value,
  expected_invoice_updated_at: &str,
) -> Result<(), String> {
  let id = text_field(receipt, "id")?;
  let number = text_field(receipt, "number")?;
  let invoice_id = text_field(receipt, "invoiceId")?;
  let created_at = text_field(receipt, "createdAt")?;
  let amount = integer_field(receipt, "amount")?;
  let paid_before = integer_field(receipt, "paidBefore")?;
  let stale = "The invoice changed or was removed. Reload before recording payment.";
  let transaction = connection.transaction().map_err(db_error)?;
  let current: Option<String> = transaction
    .query_row("SELECT updated_at FROM invoices WHERE id = ?1", [invoice_id], |row| row.get(0))
    .optional()
    .map_err(db_error)?;
  if current.as_deref() != Some(expected_invoice_updated_at) {
    return Err(stale.to_owned());
  }
  let duplicate: Option<String> = transaction
    .query_row("SELECT id FROM receipts WHERE number = ?1", [number], |row| row.get(0))
    .optional()
    .map_err(db_error)?;
  if duplicate.is_some() {
    return Err("That receipt number is already in use.".to_owned());
  }
  let paid: i64 = transaction
    .query_row("SELECT COALESCE(SUM(amount), 0) FROM receipts WHERE invoice_id = ?1", [invoice_id], |row| row.get(0))
    .map_err(db_error)?;
  if paid != paid_before {
    return Err(stale.to_owned());
  }
  transaction
    .execute(
      "INSERT INTO receipts (id, number, invoice_id, amount, created_at, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
      rusqlite::params![id, number, invoice_id, amount, created_at, receipt.to_string()],
    )
    .map_err(db_error)?;
  transaction.commit().map_err(db_error)
}

pub fn delete_invoice(connection: &mut Connection, id: &str) -> Result<(), String> {
  let transaction = connection.transaction().map_err(db_error)?;
  let linked: i64 = transaction
    .query_row("SELECT COUNT(*) FROM receipts WHERE invoice_id = ?1", [id], |row| row.get(0))
    .map_err(db_error)?;
  if linked > 0 {
    return Err("Remove linked receipts before deleting this invoice.".to_owned());
  }
  transaction.execute("DELETE FROM invoices WHERE id = ?1", [id]).map_err(db_error)?;
  transaction.commit().map_err(db_error)
}

pub fn delete_receipt(connection: &Connection, id: &str) -> Result<(), String> {
  connection.execute("DELETE FROM receipts WHERE id = ?1", [id]).map_err(db_error)?;
  Ok(())
}

pub fn save_setting(connection: &Connection, key: &str, data: &Value) -> Result<(), String> {
  connection
    .execute(
      "INSERT INTO settings (key, data) VALUES (?1, ?2)
       ON CONFLICT(key) DO UPDATE SET data = excluded.data",
      [key, &data.to_string()],
    )
    .map_err(db_error)?;
  Ok(())
}

pub fn read_setting(connection: &Connection, key: &str) -> Result<Option<Value>, String> {
  let data: Option<String> = connection
    .query_row("SELECT data FROM settings WHERE key = ?1", [key], |row| row.get(0))
    .optional()
    .map_err(db_error)?;
  match data {
    Some(data) => serde_json::from_str(&data)
      .map(Some)
      .map_err(|error| format!("A stored setting is corrupted: {error}")),
    None => Ok(None),
  }
}

/// Atomically replaces every record, used by backup restore and the
/// IndexedDB migration. Fails when the database no longer matches the state
/// the replacement was computed from.
pub fn replace_all(
  connection: &mut Connection,
  backup: &Value,
  expected_invoices: &[(String, String)],
  expected_receipts: &[String],
  expected_defaults: &Value,
) -> Result<(), String> {
  let invoices = backup
    .get("invoices")
    .and_then(Value::as_array)
    .ok_or("The backup is missing its invoices.")?;
  let receipts = backup
    .get("receipts")
    .and_then(Value::as_array)
    .ok_or("The backup is missing its receipts.")?;
  let defaults = backup.get("defaults").ok_or("The backup is missing its defaults.")?;
  let transaction = connection.transaction().map_err(db_error)?;
  let mut current_invoices = {
    let mut statement = transaction
      .prepare("SELECT id, updated_at FROM invoices")
      .map_err(db_error)?;
    let rows = statement
      .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
      .map_err(db_error)?
      .collect::<Result<Vec<(String, String)>, _>>()
      .map_err(db_error)?;
    rows
  };
  let mut current_receipts = {
    let mut statement = transaction.prepare("SELECT id FROM receipts").map_err(db_error)?;
    let rows = statement
      .query_map([], |row| row.get::<_, String>(0))
      .map_err(db_error)?
      .collect::<Result<Vec<String>, _>>()
      .map_err(db_error)?;
    rows
  };
  current_invoices.sort();
  current_receipts.sort();
  let mut expected_invoices = expected_invoices.to_vec();
  let mut expected_receipts = expected_receipts.to_vec();
  expected_invoices.sort();
  expected_receipts.sort();
  if current_invoices != expected_invoices || current_receipts != expected_receipts {
    return Err("Local records changed since the pre-restore backup. Try again.".to_owned());
  }
  if &read_setting(&transaction, "defaults")?.unwrap_or(Value::Null) != expected_defaults {
    return Err("Local defaults changed while importing. Upload the backup again.".to_owned());
  }
  transaction.execute("DELETE FROM receipts", []).map_err(db_error)?;
  transaction.execute("DELETE FROM invoices", []).map_err(db_error)?;
  transaction.execute("DELETE FROM settings", []).map_err(db_error)?;
  for invoice in invoices {
    transaction
      .execute(
        "INSERT INTO invoices (id, number, updated_at, data) VALUES (?1, ?2, ?3, ?4)",
        [
          text_field(invoice, "id")?,
          text_field(invoice, "number")?,
          text_field(invoice, "updatedAt")?,
          &invoice.to_string(),
        ],
      )
      .map_err(db_error)?;
  }
  for receipt in receipts {
    transaction
      .execute(
        "INSERT INTO receipts (id, number, invoice_id, amount, created_at, data) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        rusqlite::params![
          text_field(receipt, "id")?,
          text_field(receipt, "number")?,
          text_field(receipt, "invoiceId")?,
          integer_field(receipt, "amount")?,
          text_field(receipt, "createdAt")?,
          receipt.to_string(),
        ],
      )
      .map_err(db_error)?;
  }
  transaction
    .execute(
      "INSERT INTO settings (key, data) VALUES ('defaults', ?1)",
      [defaults.to_string()],
    )
    .map_err(db_error)?;
  transaction.commit().map_err(db_error)
}

#[tauri::command]
pub fn storage_all(state: tauri::State<Storage>) -> Result<Value, String> {
  let connection = state.lock()?;
  all(&connection)
}

#[tauri::command]
pub fn storage_save_invoice(
  state: tauri::State<Storage>,
  record: Value,
  expected_updated_at: Option<String>,
  total_cents: i64,
) -> Result<(), String> {
  let mut connection = state.lock()?;
  save_invoice(&mut connection, &record, expected_updated_at.as_deref(), total_cents)
}

#[tauri::command]
pub fn storage_create_receipt(
  state: tauri::State<Storage>,
  receipt: Value,
  expected_invoice_updated_at: String,
) -> Result<(), String> {
  let mut connection = state.lock()?;
  create_receipt(&mut connection, &receipt, &expected_invoice_updated_at)
}

#[tauri::command]
pub fn storage_delete_invoice(state: tauri::State<Storage>, id: String) -> Result<(), String> {
  let mut connection = state.lock()?;
  delete_invoice(&mut connection, &id)
}

#[tauri::command]
pub fn storage_delete_receipt(state: tauri::State<Storage>, id: String) -> Result<(), String> {
  let connection = state.lock()?;
  delete_receipt(&connection, &id)
}

#[tauri::command]
pub fn storage_save_defaults(state: tauri::State<Storage>, defaults: Value) -> Result<(), String> {
  let connection = state.lock()?;
  save_setting(&connection, "defaults", &defaults)
}

#[tauri::command]
pub fn storage_read_setting(state: tauri::State<Storage>, key: String) -> Result<Option<Value>, String> {
  let connection = state.lock()?;
  read_setting(&connection, &key)
}

#[tauri::command]
pub fn storage_save_setting(state: tauri::State<Storage>, key: String, data: Value) -> Result<(), String> {
  let connection = state.lock()?;
  save_setting(&connection, &key, &data)
}

#[tauri::command]
pub fn storage_replace_all(
  state: tauri::State<Storage>,
  backup: Value,
  expected_invoices: Vec<(String, String)>,
  expected_receipts: Vec<String>,
  expected_defaults: Value,
) -> Result<(), String> {
  let mut connection = state.lock()?;
  replace_all(&mut connection, &backup, &expected_invoices, &expected_receipts, &expected_defaults)
}

#[cfg(test)]
mod tests {
  use super::*;

  fn invoice(id: &str, number: &str, updated_at: &str) -> Value {
    json!({ "id": id, "number": number, "updatedAt": updated_at, "memo": "demo" })
  }

  fn receipt(id: &str, number: &str, invoice_id: &str, amount: i64, paid_before: i64) -> Value {
    json!({
      "id": id, "number": number, "invoiceId": invoice_id, "amount": amount,
      "paidBefore": paid_before, "createdAt": "2026-11-25T12:00:00.000Z"
    })
  }

  fn storage() -> Storage {
    Storage::in_memory().unwrap()
  }

  #[test]
  fn saves_and_reloads_documents_with_defaults() {
    let store = storage();
    let mut connection = store.lock().unwrap();
    save_invoice(&mut connection, &invoice("a", "INV-1", "t1"), None, 1000).unwrap();
    save_setting(&connection, "defaults", &json!({ "taxRate": "5" })).unwrap();
    let everything = all(&connection).unwrap();
    assert_eq!(everything["invoices"][0]["number"], "INV-1");
    assert_eq!(everything["defaults"]["taxRate"], "5");
    assert_eq!(everything["receipts"].as_array().unwrap().len(), 0);
  }

  #[test]
  fn enforces_invoice_freshness_and_unique_numbers() {
    let store = storage();
    let mut connection = store.lock().unwrap();
    save_invoice(&mut connection, &invoice("a", "INV-1", "t1"), None, 1000).unwrap();
    let missing = save_invoice(&mut connection, &invoice("b", "INV-2", "t1"), Some("t1"), 1000);
    assert_eq!(missing.unwrap_err(), "This invoice no longer exists. Reload the list.");
    let stale = save_invoice(&mut connection, &invoice("a", "INV-1", "t2"), Some("t0"), 1000);
    assert_eq!(stale.unwrap_err(), "This invoice changed in another tab. Reload before saving.");
    let duplicate = save_invoice(&mut connection, &invoice("b", "INV-1", "t1"), None, 1000);
    assert_eq!(duplicate.unwrap_err(), "That invoice number is already in use.");
    save_invoice(&mut connection, &invoice("a", "INV-renamed", "t2"), Some("t1"), 1000).unwrap();
    let everything = all(&connection).unwrap();
    assert_eq!(everything["invoices"][0]["number"], "INV-renamed");
  }

  #[test]
  fn guards_receipts_against_stale_invoices_and_double_spend() {
    let store = storage();
    let mut connection = store.lock().unwrap();
    save_invoice(&mut connection, &invoice("a", "INV-1", "t1"), None, 10000).unwrap();
    create_receipt(&mut connection, &receipt("r1", "REC-1", "a", 4000, 0), "t1").unwrap();
    let stale = create_receipt(&mut connection, &receipt("r2", "REC-2", "a", 1000, 4000), "t0");
    assert_eq!(stale.unwrap_err(), "The invoice changed or was removed. Reload before recording payment.");
    let duplicate = create_receipt(&mut connection, &receipt("r2", "REC-1", "a", 1000, 4000), "t1");
    assert_eq!(duplicate.unwrap_err(), "That receipt number is already in use.");
    let drifted = create_receipt(&mut connection, &receipt("r2", "REC-2", "a", 1000, 0), "t1");
    assert_eq!(drifted.unwrap_err(), "The invoice changed or was removed. Reload before recording payment.");
    create_receipt(&mut connection, &receipt("r2", "REC-2", "a", 1000, 4000), "t1").unwrap();
    assert_eq!(all(&connection).unwrap()["receipts"].as_array().unwrap().len(), 2);
  }

  #[test]
  fn blocks_orphaning_deletes_and_out_of_range_balances() {
    let store = storage();
    let mut connection = store.lock().unwrap();
    save_invoice(&mut connection, &invoice("a", "INV-1", "t1"), None, 10000).unwrap();
    create_receipt(&mut connection, &receipt("r1", "REC-1", "a", 4000, 0), "t1").unwrap();
    let blocked = delete_invoice(&mut connection, "a");
    assert_eq!(blocked.unwrap_err(), "Remove linked receipts before deleting this invoice.");
    let out_of_range = save_invoice(&mut connection, &invoice("a", "INV-1", "t2"), Some("t1"), MAX_CENTS + 4001);
    assert_eq!(out_of_range.unwrap_err(), "Balance is outside the supported monetary range.");
    delete_receipt(&connection, "r1").unwrap();
    delete_invoice(&mut connection, "a").unwrap();
    assert_eq!(all(&connection).unwrap()["invoices"].as_array().unwrap().len(), 0);
  }

  #[test]
  fn replaces_everything_atomically_only_from_the_expected_state() {
    let store = storage();
    let mut connection = store.lock().unwrap();
    save_invoice(&mut connection, &invoice("a", "INV-1", "t1"), None, 10000).unwrap();
    create_receipt(&mut connection, &receipt("r1", "REC-1", "a", 4000, 0), "t1").unwrap();
    let backup = json!({
      "version": 1,
      "invoices": [invoice("b", "INV-9", "t9")],
      "receipts": [receipt("r9", "REC-9", "b", 100, 0)],
      "defaults": { "taxRate": "13" }
    });
    let expected = vec![("a".to_owned(), "t1".to_owned())];
    let drifted = replace_all(&mut connection, &backup, &expected, &[], &Value::Null);
    assert_eq!(drifted.unwrap_err(), "Local records changed since the pre-restore backup. Try again.");
    let stale_defaults = replace_all(&mut connection, &backup, &expected, &["r1".to_owned()], &json!({ "taxRate": "5" }));
    assert!(stale_defaults.unwrap_err().contains("Local defaults changed"));
    replace_all(&mut connection, &backup, &expected, &["r1".to_owned()], &Value::Null).unwrap();
    let everything = all(&connection).unwrap();
    assert_eq!(everything["invoices"][0]["number"], "INV-9");
    assert_eq!(everything["receipts"][0]["number"], "REC-9");
    assert_eq!(everything["defaults"]["taxRate"], "13");
  }
}
