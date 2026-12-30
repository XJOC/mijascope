//! What ClickHouse spells its own way: the marker of a value, the settings a
//! query may carry, and the names the SQL guard refuses.

use sqlparser::dialect::ClickHouseDialect;

use crate::source::SourceKind;
use crate::template::{BindValue, comment_end, is_identifier_byte, quoted_end};

pub(crate) const DIALECT: ClickHouseDialect = ClickHouseDialect {};

/// Functions refused by name, written here in lower case. Most of the server's
/// own names keep their case, and a few answer to any, so the case never lets
/// a name through.
const FORBIDDEN_FUNCTIONS: &[&str] = &[
    // Read a table that is an argument, or named in one.
    "in",
    "notin",
    "globalin",
    "globalnotin",
    "nullin",
    "notnullin",
    "globalnullin",
    "globalnotnullin",
    "inignoreset",
    "notinignoreset",
    "globalinignoreset",
    "globalnotinignoreset",
    "nullinignoreset",
    "notnullinignoreset",
    "globalnullinignoreset",
    "globalnotnullinignoreset",
    "joinget",
    "joingetornull",
    "hascolumnintable",
    // Reads a file of the server, which 24.8 lets every account do.
    "file",
    // Settings of the session, of the server and of a table.
    "getsetting",
    "getsettingordefault",
    "current_setting",
    "globalvariable",
    "getserversetting",
    "getmergetreesetting",
    "getmacro",
    "getmaxtablenamelengthfordatabase",
    "getqueryprofileevent",
    // Who the connection is, and the request it came with.
    "user",
    "currentuser",
    "current_user",
    "session_user",
    "authenticateduser",
    "authuser",
    "pggetuserbyid",
    "pg_get_userbyid",
    "currentprofiles",
    "enabledprofiles",
    "defaultprofiles",
    "currentroles",
    "enabledroles",
    "defaultroles",
    "queryid",
    "query_id",
    "currentqueryid",
    "current_query_id",
    "initialqueryid",
    "initial_query_id",
    "initialquerystarttime",
    "initial_query_start_time",
    "currentrequesturl",
    "currenthandler",
    "getclienthttpheader",
    // What and where the server is.
    "hostname",
    "fqdn",
    "fullhostname",
    "displayname",
    "serveruuid",
    "uptime",
    "zookeepersessionuptime",
    "buildid",
    "tcpport",
    "getserverport",
    "getoskernelversion",
    "shardnum",
    "shardcount",
    "showcertificate",
    // Stall a query, write to the log of the server, or take a number that no
    // other query is given again.
    "sleep",
    "sleepeachrow",
    "logtrace",
    "generateserialid",
    // Run a model that the server keeps, or one in a file.
    "catboostevaluate",
    "evalmlmethod",
    "predictxgboost",
    // Read the program of the server itself.
    "addresstoline",
    "addresstolinewithinlines",
    "addresstosymbol",
    "demangle",
];

/// Families refused by how they begin: the server's internal functions, those
/// that ask a language model, the dictionaries, which are named in text and may
/// be of any database, and the state of its disks and transactions.
const FORBIDDEN_PREFIXES: &[&str] = &[
    "__",
    "ai",
    "dict",
    "filesystem",
    "naivebayesclassifier",
    "transaction",
];

/// What may stand in a `FROM` as a call. The others read files, other servers
/// and tables named in text.
const TABLE_FUNCTIONS: &[&str] = &["numbers", "numbers_mt", "generateseries", "generate_series"];

/// `name` is the function's last name part, in any letter case.
pub(crate) fn is_forbidden_function(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    FORBIDDEN_FUNCTIONS.contains(&lower.as_str())
        || FORBIDDEN_PREFIXES
            .iter()
            .any(|prefix| lower.starts_with(prefix))
}

pub(crate) fn is_table_function(name: &str) -> bool {
    TABLE_FUNCTIONS.contains(&name.to_ascii_lowercase().as_str())
}

/// Calls without parentheses. `user` is one too, on the newest servers and
/// where no column has the name, but then it is what people call a column.
pub(crate) fn is_session_name(name: &str) -> bool {
    ["current_user", "session_user"]
        .iter()
        .any(|session| session.eq_ignore_ascii_case(name))
}

/// The types a marker may name. `Identifier` is not one of them: such a value
/// would be the name of a table.
const MARKER_TYPES: [&str; 6] = ["String", "Int64", "UInt64", "Float64", "Date", "Date32"];

/// The marker of the value that is sent as `p<number>`. It names a type, which
/// the server reads the value as.
pub(crate) fn marker(number: usize, value: &BindValue) -> String {
    let type_name = match value {
        BindValue::Text(_) => "String",
        BindValue::Int(_) => "Int64",
        BindValue::UInt(_) => "UInt64",
        BindValue::Float(_) => "Float64",
        // A `Date` meets a time in the time zone of its column, and a `Date32`
        // in that of the server. The days outside are those that a `DateTime`
        // does not reach, and the day after the last of them neither.
        BindValue::Date(day) if ("1970-01-01".."2106-01-01").contains(&day.as_str()) => "Date",
        BindValue::Date(_) => "Date32",
    };
    format!("{{p{number}:{type_name}}}")
}

/// The length of the marker that `text` begins with.
pub(crate) fn marker_length(text: &str) -> Option<usize> {
    let end = text.find('}')?;
    let (number, type_name) = text.get(..end)?.strip_prefix("{p")?.split_once(':')?;
    let is_marker = !number.is_empty()
        && number.bytes().all(|byte| byte.is_ascii_digit())
        && MARKER_TYPES.contains(&type_name);
    is_marker.then_some(end + 1)
}

/// The one setting a query may carry in its text: a join that finds no row then
/// answers NULL, as every other engine does, and not 0 or an empty text.
pub(crate) const NULLS_SETTING: &str = "join_use_nulls";

/// Splits `SETTINGS join_use_nulls = 1` off the end of a query, with whatever
/// blanks and comments follow it. The second part is empty where there is none.
pub(crate) fn split_settings(sql: &str) -> (&str, &str) {
    const CLAUSE: [&str; 4] = ["SETTINGS", NULLS_SETTING, "=", "1"];
    let mut last = [(0, ""); CLAUSE.len()];
    let mut at = 0;
    while let Some(rest) = sql.get(at..).filter(|rest| !rest.is_empty()) {
        if let Some(end) = comment_end(sql, at, SourceKind::ClickHouse) {
            at = end;
            continue;
        }
        let word = rest.bytes().take_while(|&byte| is_identifier_byte(byte));
        let end =
            quoted_end(sql, at, SourceKind::ClickHouse).unwrap_or_else(|| at + word.count().max(1));
        let piece = sql.get(at..end).unwrap_or_default();
        if !piece.trim().is_empty() && piece != ";" {
            last.rotate_left(1);
            last[CLAUSE.len() - 1] = (at, piece);
        }
        at = end;
    }
    let is_clause = last
        .iter()
        .zip(CLAUSE)
        .all(|((_, piece), wanted)| piece.eq_ignore_ascii_case(wanted));
    sql.split_at(if is_clause { last[0].0 } else { sql.len() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn functions_are_judged_in_any_letter_case() {
        for name in [
            "file",
            "FILE",
            "in",
            "globalNotNullInIgnoreSet",
            "joinGet",
            "dictGetStringOrDefault",
            "dictHas",
            "hostName",
            "HOSTNAME",
            "FQDN",
            "currentUser",
            "getSetting",
            "filesystemAvailable",
            "transactionID",
            "sleepEachRow",
            "aiGenerate",
            "AIGenerate",
            "__getScalar",
            "generateSerialID",
        ] {
            assert!(is_forbidden_function(name), "{name}");
        }
        for name in [
            "sumIf",
            "toStartOfMonth",
            "arrayJoin",
            "quantile",
            "isNull",
            "now",
            "version",
            "generateUUIDv4",
            "fileName",
            "domain",
        ] {
            assert!(!is_forbidden_function(name), "{name}");
        }
    }

    #[test]
    fn only_functions_that_count_stand_in_a_from() {
        for name in ["numbers", "NUMBERS", "generate_series", "generateSeries"] {
            assert!(is_table_function(name), "{name}");
        }
        for name in [
            "remote",
            "file",
            "url",
            "s3",
            "merge",
            "cluster",
            "executable",
            "",
        ] {
            assert!(!is_table_function(name), "{name}");
        }
    }

    #[test]
    fn a_marker_names_the_type_of_its_value() {
        let day = |day: &str| BindValue::Date(day.to_owned());
        for (value, expected) in [
            (BindValue::Text("a}'".to_owned()), "{p1:String}"),
            (BindValue::Int(-5), "{p1:Int64}"),
            (BindValue::UInt(u64::MAX), "{p1:UInt64}"),
            (BindValue::Float(0.1), "{p1:Float64}"),
            (day("1970-01-01"), "{p1:Date}"),
            (day("2105-12-31"), "{p1:Date}"),
            (day("1969-12-31"), "{p1:Date32}"),
            (day("2106-01-01"), "{p1:Date32}"),
        ] {
            let marker = marker(1, &value);
            assert_eq!(marker, expected);
            assert_eq!(marker_length(&marker), Some(marker.len()));
        }
        assert_eq!(marker_length("{p12:Int64} + {p2:Int64}"), Some(11));
        for text in [
            "",
            "{",
            "{p1:Identifier}",
            "{p1:String",
            "{p1: String}",
            "{p:String}",
            "{px:String}",
            "{name:String}",
            "{'a': 1}",
            "p1:String}",
        ] {
            assert_eq!(marker_length(text), None, "{text}");
        }
    }

    #[test]
    fn the_settings_are_split_off_the_end_of_a_query_alone() {
        const CLAUSE: &str = "SETTINGS join_use_nulls = 1";
        for tail in [
            CLAUSE,
            "settings join_use_nulls=1;",
            "SETTINGS /* why */ join_use_nulls -- how\n = 1 ; -- end",
        ] {
            let sql = format!("SELECT ';' AS a FROM t\n{tail}");
            assert_eq!(split_settings(&sql), ("SELECT ';' AS a FROM t\n", tail));
        }
        for sql in [
            "",
            "SELECT 1",
            "SELECT 'SETTINGS join_use_nulls = 1'",
            "SELECT 1 -- SETTINGS join_use_nulls = 1",
            "SELECT * FROM (SELECT 1 SETTINGS join_use_nulls = 1)",
            "SELECT 1 SETTINGS join_use_nulls = 1, max_threads = 1",
            "SELECT 1 SETTINGS join_use_nulls = 0",
            "SELECT 1 SETTINGS join_use_nulls = '1'",
            "SELECT 1 SETTINGS \"join_use_nulls\" = 1",
        ] {
            assert_eq!(split_settings(sql), (sql, ""), "{sql}");
        }
    }
}
