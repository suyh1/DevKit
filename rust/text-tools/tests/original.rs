use devkit_text_tools::{transform, transform_for_workbench};
use serde::Deserialize;
use sha2::{Digest, Sha256};

fn one() -> usize {
    1
}

#[derive(Deserialize)]
struct Case {
    tool: String,
    option: String,
    from: Option<f64>,
    to: Option<f64>,
    input: String,
    #[serde(default = "one")]
    repeat: usize,
    #[serde(default)]
    suffix: String,
    #[serde(default)]
    workbench: bool,
    #[serde(flatten)]
    expected: Expected,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Expected {
    Output { output: String },
    Error { error: String },
    LargeOutput { bytes: usize, sha256: String },
}

#[test]
fn matches_the_chromium_worker_recording() {
    for (index, line) in include_str!("../cases.jsonl").lines().enumerate() {
        let case: Case = serde_json::from_str(line).unwrap();
        let input = case.input.repeat(case.repeat) + &case.suffix;
        let run = if case.workbench {
            transform_for_workbench
        } else {
            transform
        };
        let result = if case.tool == "unicode" {
            let units: Vec<_> = input.encode_utf16().collect();
            devkit_text_tools::transform_unicode(&units, &case.option, case.workbench)
                .map(|out| String::from_utf16(&out).expect("recorded output is scalar text"))
        } else if case.tool == "radix" {
            devkit_text_tools::convert_radix(&input, case.from.unwrap(), case.to.unwrap())
        } else {
            run(&case.tool, &input, &case.option)
        };
        let context = format!("case {} ({} {})", index + 1, case.tool, case.option);
        match case.expected {
            Expected::Output { output } => assert_eq!(result, Ok(output), "{context}"),
            Expected::Error { error } => assert_eq!(result, Err(error), "{context}"),
            Expected::LargeOutput { bytes, sha256 } => {
                let output = result.expect(&context);
                assert_eq!(output.len(), bytes, "{context}");
                assert_eq!(format!("{:x}", Sha256::digest(output)), sha256, "{context}");
            }
        }
    }
}
