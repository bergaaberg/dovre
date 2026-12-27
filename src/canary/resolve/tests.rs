use crate::{diff, exec, fuzzy, rank, search};

#[test]
fn fuzzy_handles_transpositions_and_caps() {
    assert_eq!(fuzzy::damerau_levenshtein("taks", "tasks", 2), Some(1));
    assert_eq!(fuzzy::damerau_levenshtein("mobile", "moblie", 1), Some(1));
    assert_eq!(fuzzy::damerau_levenshtein("alpha", "zzzzz", 2), None);
    assert!(fuzzy::is_subsequence("pts", "packs tasks"));
    assert!(!fuzzy::is_subsequence("zpt", "packs tasks"));
}

#[test]
fn suggest_command_finds_close_typo_and_ignores_noise() {
    let cmds = ["now", "today", "packs tasks", "packs tasks list", "packs deploys"];
    assert_eq!(
        fuzzy::suggest_command(&["packs", "taks"], cmds.iter().copied()),
        Some("packs tasks".to_string())
    );
    assert_eq!(
        fuzzy::suggest_command(&["packs", "taks", "show", "FJ-82"], cmds.iter().copied()),
        Some("packs tasks".to_string())
    );
    assert_eq!(fuzzy::suggest_command(&["zzzzzzzz"], cmds.iter().copied()), None);
}

#[test]
fn resolve_emits_typo_suggestion_for_unknown_command() {
    let input = "RESOLVE\npacks taks\nOP\tcore.now\tnow\tR\t\nOP\tpack.tasks\tpacks tasks\tR\t";
    let out = exec(input);
    assert!(out.starts_with("ERR\tunknown_command\tUnknown command. Did you mean `packs tasks`?"), "{out}");

    let noise = "RESOLVE\nzzzzzzzz\nOP\tcore.now\tnow\tR\t";
    assert_eq!(exec(noise), "ERR\tunknown_command\tUnknown command. Try dovre help.");
}

#[test]
fn search_ranks_phrase_fuzzy_and_utf8_snippets() {
    let input = concat!(
        "SEARCH\n10\tmoblie menu\n",
        "DOC\t0\ttasks\tdetail\tpacks tasks show FJ-82\tCheck the mobile menu\tBroken overflow on phones\t",
        "Verify mobile menu alignment across æøå viewports\x1fSecond line\n",
        "DOC\t1\tagents\tlist\tpacks agents\tAgents\tRunning sessions\tMenu bar idle"
    );
    let out = exec(input);
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines.len(), 1);
    assert!(lines[0].starts_with("HIT\t0\t"), "{out}");

    let utf8_long = "æøå".repeat(80);
    let s = search::do_search(&format!(
        "5\tæøå\nDOC\t0\tnotes\tdetail\tpacks notes\tNote\t{}\t",
        utf8_long
    ));
    let snippet = s.splitn(4, '\t').nth(3).unwrap_or("");
    assert!(snippet.chars().count() <= 180);
}

#[test]
fn rank_enforces_viewer_dedupe_and_order() {
    let out = rank::do_rank(concat!(
        "attention\talice@example.com\t10\tblocked_agent,failed_checks,pending_decision\n",
        "ITEM\t0\tfailed_checks\t50\t100\tci-1\t\t\n",
        "ITEM\t1\tblocked_agent\t10\t200\tag-secret\t\tbob@example.com\n",
        "ITEM\t2\tblocked_agent\t20\t150\tag-old\tdup-1\talice@example.com\n",
        "ITEM\t3\tblocked_agent\t5\t120\tag-new\tdup-1\talice@example.com\n",
        "ITEM\t4\tactive_work\t1\t999\tact-1\t\t\n",
    ));
    assert_eq!(out, "OUT\t3\tdup-1\nOUT\t0\tci-1");

    let agenda = rank::do_rank(concat!(
        "agenda\t\t0\t*\n",
        "ITEM\t0\t\t0\t300\tb\t\t\n",
        "ITEM\t1\t\t0\t100\ta\t\t\n",
    ));
    assert_eq!(agenda, "OUT\t1\ta\nOUT\t0\tb");
}

#[test]
fn markdown_parses_blocks_tabs_checklists_and_filters_unsafe_urls() {
    let raw = concat!(
        "MARKDOWN\n",
        "## Release notes\n\n",
        "> Quoted **bold** and *italic* note\n\n",
        "- [x] Ship `wasm` core\n",
        "- [ ] Check [docs](https://example.com/docs) and [xss](javascript:alert(1)) and [data](data:text/html,hi)\n\n",
        "```ts\n",
        "\tconst ok = true;\n",
        "```\n",
        "Final paragraph with <script>alert(1)</script>."
    );
    let out = exec(raw);
    let lines: Vec<&str> = out.lines().collect();
    assert!(lines.contains(&"BLK\t0\th\t2"), "{out}");
    assert!(lines.contains(&"BLK\t1\tquote\t"), "{out}");
    assert!(lines.iter().any(|l| *l == "SPAN\t1\t\tstrong\t\tbold"), "{out}");
    assert!(lines.iter().any(|l| *l == "SPAN\t1\t\tem\t\titalic"), "{out}");
    assert!(lines.contains(&"BLK\t2\tlist\tul"), "{out}");
    assert!(lines.contains(&"ITEM\t2\t0\tdone"), "{out}");
    assert!(lines.contains(&"ITEM\t2\t1\ttodo"), "{out}");
    assert!(lines.contains(&"SPAN\t2\t0\tcode\t\twasm"), "{out}");
    assert!(lines.contains(&"SPAN\t2\t1\tlink\thttps://example.com/docs\tdocs"), "{out}");
    assert!(!out.contains("javascript:"), "{out}");
    assert!(!out.contains("data:text/html"), "{out}");
    assert!(lines.contains(&"SPAN\t2\t1\ttext\t\txss"), "{out}");
    assert!(lines.contains(&"BLK\t3\tcode\tts"), "{out}");
    assert!(lines.contains(&"CODE\t3\t\tconst ok = true;"), "{out}");
    assert!(lines.contains(&"BLK\t4\tp\t"), "{out}");
}

#[test]
fn diff_parses_multifile_binary_tabs_and_truncates() {
    let raw = concat!(
        "5\n",
        "diff --git a/src/a.ts b/src/a.ts\n",
        "--- a/src/a.ts\n",
        "+++ b/src/a.ts\n",
        "@@ -10,2 +10,3 @@ export function f() {\n",
        " const x = 1;\n",
        "-return x;\n",
        "+\treturn x + 1;\n",
        "+// end\n",
        "diff --git a/assets/logo.png b/assets/logo.png\n",
        "Binary files a/assets/logo.png and b/assets/logo.png differ\n",
    );
    let out = diff::do_diff(raw);
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines[0], "SUMMARY\t2\t2\t1\t0");
    assert_eq!(lines[1], "FILE\t0\tsrc/a.ts\t2\t1\t1\t0");
    assert_eq!(lines[2], "FILE\t1\tassets/logo.png\t0\t0\t0\t1");
    assert!(lines.iter().any(|l| l.starts_with("LINE\t0\tadd\t\t11\t\treturn x + 1;")));

    let trunc = diff::do_diff(concat!(
        "2\n",
        "--- a/x.txt\n+++ b/x.txt\n",
        "@@ -1,1 +1,3 @@\n",
        " a\n+b\n+c\n",
    ));
    assert!(trunc.starts_with("SUMMARY\t1\t2\t0\t1\n"));
}
