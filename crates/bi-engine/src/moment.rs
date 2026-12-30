//! A time spelled as text, for the engines that hand one over as text and for
//! the time a page sends back.

use crate::executor::Format;
use crate::template::is_valid_date;

/// `YYYY-MM-DD`, a space or a `T`, `HH:MM`, then optionally `:SS` and a
/// fraction of one to nine digits. JSON gets the `T` a browser reads as a
/// local time, CSV the space Excel reads as a date; a text already spelled
/// so is not copied. Anything else, such as a zone suffix, is not a time here.
pub(crate) fn datetime<'c>(text: &'c str, format: Format, buf: &'c mut String) -> Option<&'c str> {
    let (date, rest) = (text.get(..10)?, text.get(11..)?);
    let separator = text.as_bytes().get(10).copied()?;
    if !is_valid_date(date) || !matches!(separator, b' ' | b'T') || !is_time(rest) {
        return None;
    }
    let wanted = match format {
        Format::Json => b'T',
        Format::Csv => b' ',
    };
    if separator == wanted {
        return Some(text);
    }
    buf.push_str(date);
    buf.push(char::from(wanted));
    buf.push_str(rest);
    Some(buf)
}

/// A time with its zone after a blank, spelled as PostgreSQL's are: `Z` for UTC
/// in JSON, which a browser reads, and an offset right behind the time. A zone
/// with a name keeps it, since its offset changes in the year.
pub(crate) fn zoned<'c>(text: &'c str, format: Format, buf: &'c mut String) -> &'c str {
    let mut spelled = String::new();
    let Some((time, zone)) = text.rsplit_once(' ') else {
        return text;
    };
    let time = without_zero_fraction(time);
    let Some(iso) = datetime(time, format, &mut spelled) else {
        return text;
    };
    let (time, zone) = match (zone, format) {
        ("UTC", Format::Json) => (iso, "Z"),
        ("UTC", Format::Csv) => (iso, "+00"),
        (zone, _) if zone.starts_with(['+', '-']) => (iso, zone),
        (zone, _) => {
            buf.push_str(time);
            (" ", zone)
        }
    };
    buf.push_str(time);
    buf.push_str(zone);
    buf
}

/// Some engines write the fraction of a time even when it is zero, and MySQL
/// does not.
pub(crate) fn without_zero_fraction(text: &str) -> &str {
    match text.split_once('.') {
        Some((whole, fraction)) if fraction.bytes().all(|digit| digit == b'0') => whole,
        _ => text,
    }
}

/// `HH:MM[:SS[.f]]` with a real hour, minute and second.
pub(crate) fn is_time(text: &str) -> bool {
    let two = |part: Option<&str>, most: u32| {
        part.is_some_and(|part| {
            part.len() == 2
                && part.bytes().all(|b| b.is_ascii_digit())
                && part.parse::<u32>().is_ok_and(|n| n <= most)
        })
    };
    let mut parts = text.splitn(3, ':');
    let (hour, minute, seconds) = (parts.next(), parts.next(), parts.next());
    if !(two(hour, 23) && two(minute, 59)) {
        return false;
    }
    let Some(seconds) = seconds else {
        return true;
    };
    let (whole, fraction) = match seconds.split_once('.') {
        Some((whole, fraction)) => (whole, Some(fraction)),
        None => (seconds, None),
    };
    two(Some(whole), 59)
        && fraction.is_none_or(|digits| {
            (1..=9).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit())
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spelled(text: &str, format: Format) -> Option<String> {
        let mut buf = String::new();
        datetime(text, format, &mut buf).map(str::to_owned)
    }

    #[test]
    fn a_time_with_a_space_or_a_t_is_spelled_for_the_format() {
        for text in ["2024-05-06 07:08:09", "2024-05-06T07:08:09"] {
            assert_eq!(
                spelled(text, Format::Json).as_deref(),
                Some("2024-05-06T07:08:09")
            );
            assert_eq!(
                spelled(text, Format::Csv).as_deref(),
                Some("2024-05-06 07:08:09")
            );
        }
        assert_eq!(
            spelled("2024-05-06 07:08", Format::Json).as_deref(),
            Some("2024-05-06T07:08")
        );
        assert_eq!(
            spelled("2024-05-06 07:08:09.123456789", Format::Csv).as_deref(),
            Some("2024-05-06 07:08:09.123456789")
        );
    }

    #[test]
    fn a_time_with_a_zone_is_spelled_as_an_instant_unless_the_zone_has_a_name() {
        for (text, as_json, as_csv) in [
            (
                "2024-05-06 07:08:09.000 UTC",
                "2024-05-06T07:08:09Z",
                "2024-05-06 07:08:09+00",
            ),
            (
                "2024-05-06 07:08:09.123456 +03:00",
                "2024-05-06T07:08:09.123456+03:00",
                "2024-05-06 07:08:09.123456+03:00",
            ),
            (
                "2024-05-06 07:08:09.000 Asia/Riyadh",
                "2024-05-06 07:08:09 Asia/Riyadh",
                "2024-05-06 07:08:09 Asia/Riyadh",
            ),
            (
                "+12024-05-06 07:08:09 UTC",
                "+12024-05-06 07:08:09 UTC",
                "+12024-05-06 07:08:09 UTC",
            ),
            ("never", "never", "never"),
        ] {
            for (format, expected) in [(Format::Json, as_json), (Format::Csv, as_csv)] {
                assert_eq!(zoned(text, format, &mut String::new()), expected);
            }
        }
    }

    #[test]
    fn text_that_is_not_a_time_stays_text() {
        for text in [
            "",
            "2024-05-06",
            "2024-05-06 ",
            "2024-05-06 7:08:09",
            "2024-05-06 24:00:00",
            "2024-05-06 07:60:00",
            "2024-05-06 07:08:60",
            "2024-05-06 07:08:09.",
            "2024-05-06 07:08:09.1234567890",
            "2024-05-06 07:08:09Z",
            "2024-05-06 07:08:09+03:00",
            "2024-05-06 07:08:09 PM",
            "2024-02-30 07:08:09",
            "2024-05-06_07:08:09",
            "06/05/2024 07:08:09",
            "now",
            "٢٠٢٤-٠٥-٠٦ ٠٧:٠٨:٠٩",
        ] {
            assert_eq!(spelled(text, Format::Json), None, "{text:?}");
        }
    }
}
