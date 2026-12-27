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
    assert!(lines.iter().any(|l| l.starts_with("LINE\t0\tadd\t\t11\t") && l.ends_with("\t\treturn x + 1;")));

    let trunc = diff::do_diff(concat!(
        "2\n",
        "--- a/x.txt\n+++ b/x.txt\n",
        "@@ -1,1 +1,3 @@\n",
        " a\n+b\n+c\n",
    ));
    assert!(trunc.starts_with("SUMMARY\t1\t2\t0\t1\n"));
}

#[test]
fn diff_marks_snap_words_and_use_utf16_offsets() {
    let raw = concat!(
        "20\n",
        "--- a/a.ts\n+++ b/a.ts\n",
        "@@ -1,2 +1,2 @@\n",
        "-const label = \"🚀 foo_old\";\n",
        "+const label = \"🚀 foo_new\";\n",
        "-totally different\n",
        "+xyz\n",
    );
    let out = diff::do_diff(raw);
    let lines: Vec<&str> = out.lines().collect();
    // "🚀" is 2 UTF-16 code units; word snapping marks full `foo_old` / `foo_new`.
    let del_line = lines.iter().find(|l| l.starts_with("LINE\t0\tdel\t1\t")).unwrap();
    let add_line = lines.iter().find(|l| l.starts_with("LINE\t0\tadd\t\t1\t")).unwrap();
    assert!(del_line.contains("\t18\t25\t"), "{del_line}");
    assert!(add_line.contains("\t18\t25\t"), "{add_line}");
    // Full replacement without shared prefix/suffix emits empty mark columns.
    let del_full = lines.iter().find(|l| l.starts_with("LINE\t0\tdel\t2\t")).unwrap();
    assert!(del_full.contains("\t\t\ttotally different"), "{del_full}");
}

#[test]
fn tasks_query_enforces_privacy_stages_filters_sorts_and_counts() {
    let payload = concat!(
        "TASKS\n",
        "alice@example.com\t\t\t\tpriority\t\t0\n",
        "T\t0\t1\ttask\tnext\tnormal\t2027-01-10\t0\talice@example.com\t100\t\t0\n",
        "T\t1\t2\tbug\tdoing\tlow\t2027-01-05\t0\talice@example.com\t200\t\t0\n",
        "T\t2\t3\ttask\tnext\turgent\t\t1\tbob@example.com\t300\t\t0\n",
        "T\t3\t4\ttask\tnext\thigh\t\t1\talice@example.com\t150\thanded-off\t0\n",
        "T\t4\t5\ttask\tdone\turgent\t\t0\talice@example.com\t500\t\t0\n",
    );
    let out = exec(payload);
    let lines: Vec<&str> = out.lines().collect();
    // Bob's private task (idx 2) is excluded; counts include Alice's open & done tasks.
    assert_eq!(lines[0], "COUNTS\t3\t1\t1\t1\t0\t0\t1\t1");
    assert_eq!(&lines[1..], &["ROW\t3\treview", "ROW\t0\tready", "ROW\t1\trunning"]);

    let due_out = exec(&payload.replace("\tpriority\t\t0\n", "\tdue\t2\n"));
    let due_lines: Vec<&str> = due_out.lines().collect();
    assert_eq!(&due_lines[1..], &["ROW\t1\trunning", "ROW\t0\tready"]);

    let closed_out = exec(&payload.replace("\tpriority\t\t0\n", "\tupdated\t\t1\n"));
    assert!(closed_out.lines().nth(1).unwrap() == "ROW\t4\tdone");
}

#[test]
fn logs_classifies_folds_stacks_extracts_locations_and_clusters_errors() {
    let raw = concat!(
        "LOGS\n20\n",
        "INFO server started on port 4849\n",
        "WARN cache stale for key foo\n",
        "ERROR request 12345 failed at src/api.ts:42\n",
        "    at handleRequest (src/server.ts:91)\n",
        "    at dispatch (src/router.ts:12)\n",
        "ERROR request 99999 failed at src/api.ts:42\n",
        "INFO ok\twith\ttabs\n",
    );
    let out = exec(raw);
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines[0], "SUMMARY\t7\t2\t1\t2\t1", "{out}");
    assert!(lines[1].starts_with("TOP\t2\t3\tERROR request # failed at src/api.ts:#"), "{out}");
    assert!(lines.iter().any(|l| l.starts_with("ENTRY\t3\terror\t2\tsrc/api.ts:42\t")), "{out}");
    assert!(lines.iter().any(|l| l.ends_with("\tINFO ok\twith\ttabs")), "{out}");
}

#[test]
fn table_filters_sorts_numerically_and_exports_safe_csv() {
    let raw = concat!(
        "TABLE\n",
        "amount\tdesc\t\t\t\t0\t1\t1\n",
        "HDR\tname\tamount\tshare\tnote\n",
        "ROW\t0\tAlpha\t$90\t2.1%\t=SUM(A1)\n",
        "ROW\t1\tBeta\t$1,200\t12.5%\t-42\n",
        "ROW\t2\tGamma\t$350\t5.0%\thello, \"world\"\n",
    );
    let out = exec(raw);
    let lines: Vec<&str> = out.lines().collect();
    assert_eq!(lines[0], "META\t3\t3", "{out}");
    assert_eq!(&lines[1..4], &["IDX\t1", "IDX\t2", "IDX\t0"], "{out}");
    assert_eq!(lines[4], "CSV\tname,amount,share,note");
    assert_eq!(lines[5], "CSV\tBeta,\"$1,200\",12.5%,-42");
    assert_eq!(lines[6], "CSV\tGamma,$350,5.0%,\"hello, \"\"world\"\"\"");
    assert_eq!(lines[7], "CSV\tAlpha,$90,2.1%,'=SUM(A1)");

    let fuzzy = exec(concat!(
        "TABLE\n",
        "\tasc\t\t\tgamam\t0\t0\t1\n",
        "HDR\tname\tamount\n",
        "ROW\t0\tAlpha\t$90\n",
        "ROW\t1\tGamma\t$350\n",
    ));
    assert_eq!(fuzzy, "META\t2\t1\nIDX\t1");
}
