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
