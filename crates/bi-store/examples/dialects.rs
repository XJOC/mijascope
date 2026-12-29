//! Prints the builder's rows of databases as the browser reads them
//! (`just dialects`).

use std::collections::BTreeMap;

use bi_store::builder::{DIALECTS, Dialect};

fn main() -> Result<(), serde_json::Error> {
    let rows: BTreeMap<&str, Dialect> = DIALECTS.into_iter().collect();
    println!("{}", serde_json::to_string_pretty(&rows)?);
    Ok(())
}
