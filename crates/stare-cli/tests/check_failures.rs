//! A failed index read must not turn into a claim about what the index holds.

mod common;

use std::process::{Command, Output};

const ROE: &str = "See Roe v. Wade, 410 U.S. 113 (1973).";

fn check(index: &str, text: &str, json: bool) -> Output {
    let home = tempfile::tempdir().unwrap();
    let brief = home.path().join("brief.txt");
    std::fs::write(&brief, text).unwrap();
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_stare"));
    if json {
        cmd.arg("--json");
    }
    cmd.args(["--index", index, "check"])
        .arg(brief)
        .env("XDG_CACHE_HOME", home.path().join("cache"))
        .env("XDG_CONFIG_HOME", home.path().join("config"))
        .env("NO_PROXY", "127.0.0.1")
        .output()
        .unwrap()
}

#[test]
fn unreachable_index_is_a_failure_in_text_and_json() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let index = format!("http://{}", listener.local_addr().unwrap());
    drop(listener);
    let out = check(&index, ROE, false);
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(text.contains("couldn't check"), "{text}");
    assert!(!text.contains("not in stare.pub"));
    assert!(!out.status.success());

    let out = check(&index, ROE, true);
    let rows: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(rows[0]["status"], "lookup_failed");
    assert_eq!(rows[0]["error"], "couldn't check the index");
    assert_eq!(rows[0]["resolvable"], false);
    assert!(!out.status.success());
}

#[test]
fn check_keeps_successes_on_both_sides_of_a_failed_lookup() {
    let mirror = common::mirror();
    let mut server = mockito::Server::new();
    let manifest = mirror.index().join("manifest.json");
    let base = format!("v/{}", common::VERSION);
    let _manifest = server
        .mock("GET", "/manifest.json")
        .with_body_from_file(manifest)
        .create();
    let _ok = server
        .mock("GET", format!("/{base}/a2d/31.idx.gz").as_str())
        .with_body_from_file(mirror.index().join(&base).join("a2d/31.idx.gz"))
        .create();
    let failed = server
        .mock("GET", format!("/{base}/a3d/250.idx.gz").as_str())
        .with_status(503)
        .expect(1)
        .create();
    let out = check(
        &server.url(),
        "See 31 A.2d 647. See 250 A.3d 100. Id. at 101. See 31 A.2d 657.",
        true,
    );
    let rows: Vec<serde_json::Value> = serde_json::from_slice(&out.stdout).unwrap();
    let statuses: Vec<_> = rows.iter().map(|c| c["status"].as_str().unwrap()).collect();
    assert_eq!(
        statuses,
        ["found", "lookup_failed", "lookup_failed", "found"]
    );
    assert!(!out.status.success());
    failed.assert();
}

#[test]
fn failed_label_lookup_does_not_fall_through_to_a_missing_bin() {
    let mut server = mockito::Server::new();
    let _manifest = server
        .mock("GET", "/manifest.json")
        .with_status(404)
        .create();
    let multi = server
        .mock("GET", "/a2d/31.multi")
        .with_status(503)
        .create();
    let bin = server
        .mock("GET", "/a2d/31.bin")
        .with_status(404)
        .expect(0)
        .create();
    let out = check(&server.url(), "See 31 A.2d xxix.", true);
    let rows: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(rows[0]["status"], "lookup_failed");
    assert!(!out.status.success());
    multi.assert();
    bin.assert();
}

#[test]
fn failed_manifest_is_not_a_missing_legacy_volume() {
    let mut server = mockito::Server::new();
    let manifest = server
        .mock("GET", "/manifest.json")
        .with_status(503)
        .create();
    let _bin = server.mock("GET", "/us/410.bin").with_status(404).create();
    let out = check(&server.url(), ROE, true);
    let rows: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(rows[0]["status"], "lookup_failed");
    assert!(!out.status.success());
    manifest.assert();
}

#[test]
fn failed_legacy_volume_is_not_a_miss() {
    let mut server = mockito::Server::new();
    let _manifest = server
        .mock("GET", "/manifest.json")
        .with_status(404)
        .create();
    let bin = server.mock("GET", "/us/410.bin").with_status(503).create();
    let out = check(&server.url(), ROE, false);
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(text.contains("couldn't check"), "{text}");
    assert!(!out.status.success());
    bin.assert();
}

#[test]
fn missing_volume_is_still_not_held() {
    let mut server = mockito::Server::new();
    let _manifest = server
        .mock("GET", "/manifest.json")
        .with_status(404)
        .create();
    let bin = server.mock("GET", "/us/410.bin").with_status(404).create();
    let out = check(&server.url(), ROE, false);
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(text.contains("not in stare.pub"), "{text}");
    assert!(out.status.success());
    bin.assert();
}
