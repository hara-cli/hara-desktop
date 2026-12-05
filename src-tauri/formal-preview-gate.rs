// Build-time only guard. The official workflows and signed-Mac entry explicitly
// mark their Cargo invocation. Inspect effective Cargo-generated feature flags,
// not argv text, so defaults, --all-features and indirect activation are covered.
pub fn check(formal: Option<&std::ffi::OsStr>, p2: bool, local_b: bool) -> Result<(), &'static str> {
    match formal {
        None => Ok(()), // a local trial, not a release permission
        Some(value) if value == "1" => {
            if p2 || local_b {
                Err("trial-only P2/local-b features are forbidden in a formal build")
            } else {
                Ok(())
            }
        }
        Some(_) => Err("invalid formal preview closed marker"),
    }
}

#[cfg(test)]
mod tests {
    use super::check;
    use std::ffi::OsStr;

    #[test]
    fn formal_rejects_each_trial_feature_and_accepts_closed() {
        let formal = Some(OsStr::new("1"));
        assert!(check(formal, false, false).is_ok());
        for (p2, local) in [(true, false), (false, true), (true, true)] {
            assert!(check(formal, p2, local).is_err());
        }
    }

    #[test]
    fn local_admission_is_unchanged_and_unknown_marker_fails_closed() {
        for (p2, local) in [(false, false), (true, false), (true, true)] {
            assert!(check(None, p2, local).is_ok());
        }
        for value in ["", "0", "true", "2"] {
            assert!(check(Some(OsStr::new(value)), false, false).is_err());
        }
    }
}
