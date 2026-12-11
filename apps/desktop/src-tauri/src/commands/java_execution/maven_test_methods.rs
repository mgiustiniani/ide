//! Correlate JUnit Platform method identities with fresh Surefire report rows.
use super::{
    executable_name,
    gradle_test_methods::value_source_descriptor,
    launch_settings::LaunchFile,
    main_class,
    test_results::{read_owned_test_metadata, Case, MethodSource},
    Invocation,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

pub(super) fn can_attach(workspace: &Path, project: &Path, config: &super::Configuration) -> bool {
    const PROPERTY: &str = "maven.test.additionalClasspath";
    let overrides = |value: &str| value.contains(PROPERTY);
    for name in [
        "MAVEN_ARGS",
        "MAVEN_OPTS",
        "JAVA_TOOL_OPTIONS",
        "JDK_JAVA_OPTIONS",
        "_JAVA_OPTIONS",
    ] {
        let configured = config
            .environment
            .iter()
            .find(|variable| variable.name == name);
        if configured
            .map(|variable| overrides(&variable.value))
            .unwrap_or_else(|| std::env::var(name).is_ok_and(|value| overrides(&value)))
        {
            return false;
        }
    }
    for directory in project
        .ancestors()
        .take_while(|path| path.starts_with(workspace))
    {
        for filename in [".mvn/maven.config", ".mvn/jvm.config"] {
            let path = directory.join(filename);
            if path.exists() {
                let Ok(metadata) = path.metadata() else {
                    return false;
                };
                if !metadata.is_file()
                    || metadata.len() > 64 * 1024
                    || fs::read_to_string(path).map_or(true, |value| overrides(&value))
                {
                    return false;
                }
            }
        }
    }
    true
}

const LISTENER: &str = "org.ide.testing.IdeMavenTestMethodListener";

pub(super) struct Artifact {
    source: LaunchFile,
    stubs: PathBuf,
    classes: PathBuf,
    events: PathBuf,
    request: String,
}

impl Artifact {
    pub fn create() -> Result<Self, String> {
        let mut source = LaunchFile::create(
            "IdeMavenTestMethodListener.java",
            include_bytes!("IdeMavenTestMethodListener.java"),
        )?;
        let root = source.managed_directory().to_path_buf();
        let request = root
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or("Missing test metadata request identity.")?
            .to_owned();
        let stubs = root.join("compile-only");
        let classes = root.join("listener");
        let events = root.join("methods.tsv");
        let setup = || -> std::io::Result<()> {
            let services = classes.join("META-INF/services");
            fs::create_dir_all(&services)?;
            fs::write(
                services.join("org.junit.platform.launcher.TestExecutionListener"),
                LISTENER,
            )?;
            // Only compile the listener into the test classpath. The actual JUnit API comes from Surefire.
            for (file, definition) in JUNIT_SIGNATURES {
                let stub = stubs.join(file);
                fs::create_dir_all(stub.parent().expect("JUnit signature has a package"))?;
                fs::write(stub, definition)?;
            }
            fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(&events)?;
            Ok(())
        };
        setup().map_err(|_| "Cannot prepare Maven test method metadata.")?;
        Ok(Self {
            source,
            stubs,
            classes,
            events,
            request,
        })
    }

    pub fn compile_invocation(&self, directory: &Path, jdk: &Path) -> Result<Invocation, String> {
        let path = |value: &Path| {
            value
                .to_str()
                .map(str::to_owned)
                .ok_or("Maven test method metadata needs UTF-8 paths.")
        };
        Ok(Invocation {
            directory: directory.to_path_buf(),
            executable: jdk.join("bin").join(executable_name("javac")),
            arguments: vec![
                "-proc:none".into(),
                "-implicit:none".into(),
                "-Xlint:-options".into(),
                "-source".into(),
                "8".into(),
                "-target".into(),
                "8".into(),
                "-sourcepath".into(),
                path(&self.stubs)?,
                "-d".into(),
                path(&self.classes)?,
                path(&self.source.path)?,
            ],
            interactive: false,
            java_home: jdk.to_path_buf(),
            launch_file: None,
            discovery: None,
            coverage: None,
            auxiliary_files: vec![],
            profile_path: None,
            test_report_path: None,
        })
    }

    pub fn attach(&self, invocation: &mut Invocation) -> Option<()> {
        if invocation
            .arguments
            .iter()
            .any(|arg| arg.contains("maven.test.additionalClasspath"))
        {
            return None;
        }
        let classes = self.classes.to_str()?.to_owned();
        let events = self.events.to_str()?.to_owned();
        if classes.contains(',')
            || !self
                .classes
                .join("org/ide/testing/IdeMavenTestMethodListener.class")
                .is_file()
        {
            return None;
        }
        invocation.arguments.extend([
            format!("-Dmaven.test.additionalClasspath={classes}"),
            format!("-Dide.maven.test.methods={events}"),
            format!("-Dide.maven.test.methods.request={}", self.request),
        ]);
        Some(())
    }

    pub fn read(&self, workspace: &Path) -> Result<MethodIndex, String> {
        self.read_scoped(workspace, false)
    }

    pub fn gradle_settings(&self) -> serde_json::Value {
        serde_json::json!({
            "source": self.source.path,
            "stubs": self.stubs,
            "classes": self.classes,
            "events": self.events,
            "request": self.request,
        })
    }

    pub fn read_gradle(&self, workspace: &Path) -> Result<MethodIndex, String> {
        let index = self.read_scoped(workspace, true)?;
        if index.0.is_empty() {
            return Err("The JUnit Platform did not report test method identities.".into());
        }
        Ok(index)
    }

    fn read_scoped(&self, workspace: &Path, gradle: bool) -> Result<MethodIndex, String> {
        let directory = self
            .events
            .parent()
            .ok_or("Missing test metadata directory.")?;
        let bytes = read_owned_test_metadata(directory, &self.events)?;
        parse_scoped(&bytes, &self.request, workspace, gradle)
    }
}

const JUNIT_SIGNATURES: &[(&str, &str)] = &[
    ("org/junit/platform/launcher/TestExecutionListener.java",
        "package org.junit.platform.launcher;
         public interface TestExecutionListener {
           void executionFinished(TestIdentifier test, org.junit.platform.engine.TestExecutionResult result);
           void executionSkipped(TestIdentifier test, String reason);
         }"),
    ("org/junit/platform/launcher/TestIdentifier.java",
        "package org.junit.platform.launcher;
         public abstract class TestIdentifier {
           public abstract boolean isTest();
           public abstract java.util.Optional<org.junit.platform.engine.TestSource> getSource();
           public abstract String getLegacyReportingName();
           public abstract String getDisplayName();
         }"),
    ("org/junit/platform/engine/TestExecutionResult.java",
        "package org.junit.platform.engine;
         public abstract class TestExecutionResult {
           public enum Status { SUCCESSFUL, FAILED, ABORTED }
           public abstract Status getStatus();
         }"),
    ("org/junit/platform/engine/TestSource.java", "package org.junit.platform.engine; public interface TestSource {}"),
    ("org/junit/platform/engine/support/descriptor/MethodSource.java",
        "package org.junit.platform.engine.support.descriptor;
         public abstract class MethodSource implements org.junit.platform.engine.TestSource {
           public abstract Class<?> getJavaClass();
           public abstract java.lang.reflect.Method getJavaMethod();
           public abstract String getClassName();
           public abstract String getMethodName();
           public abstract String getMethodParameterTypes();
         }"),
];

#[derive(Debug)]
struct Event {
    method: String,
    descriptor: Option<&'static str>,
    legacy: String,
    display: String,
    outcome: String,
}

pub(super) struct MethodIndex(BTreeMap<(PathBuf, String), Vec<Event>>);

fn parse_scoped(bytes: &[u8], request: &str, workspace: &Path, gradle: bool) -> Result<MethodIndex, String> {
    let invalid = "Invalid JUnit Platform test method metadata.";
    let mut groups = BTreeMap::<_, Vec<_>>::new();
    if bytes.is_empty() {
        return Ok(MethodIndex(groups));
    }
    let text = std::str::from_utf8(bytes).map_err(|_| invalid)?;
    if !text.ends_with('\n') {
        return Err(invalid.into());
    }
    for (index, line) in text.lines().enumerate() {
        if index >= 10_000 || line.len() > 32768 {
            return Err(invalid.into());
        }
        let mut fields = line.split('\t');
        if fields.next() != Some(request) {
            return Err(invalid.into());
        }
        let outcome = fields
            .next()
            .filter(|value| matches!(*value, "success" | "failure" | "skipped"))
            .ok_or(invalid)?;
        let decoded = fields
            .map(|part| {
                let bytes = STANDARD.decode(part).map_err(|_| invalid)?;
                if bytes.len() > 4096 || bytes.contains(&0) {
                    return Err(invalid);
                }
                String::from_utf8(bytes).map_err(|_| invalid)
            })
            .collect::<Result<Vec<_>, _>>()?;
        let (fields, scope) = if gradle {
            let (last, fields) = decoded.split_last().ok_or(invalid)?;
            (fields, Some(Path::new(last)))
        } else {
            (decoded.as_slice(), None)
        };
        let [origin, class, method, types, legacy, display] = fields else {
            return Err(invalid.into());
        };
        if !main_class(class) || !main_class(method) || method.contains('.') || legacy.is_empty() {
            continue;
        }
        let origin = Path::new(origin);
        let Ok(origin) = origin.canonicalize() else {
            continue;
        };
        if !origin.starts_with(workspace) || !origin.is_dir() {
            continue;
        }
        let group = match scope {
            Some(report) => {
                if !report.is_absolute() {
                    return Err(invalid.into());
                }
                let report = report.canonicalize().map_err(|_| invalid)?;
                if !report.starts_with(workspace) || !report.is_dir() {
                    return Err(invalid.into());
                }
                report
            }
            None => {
                let Some(module) = origin
                    .ancestors()
                    .take_while(|path| path.starts_with(workspace))
                    .find(|path| path.join("pom.xml").is_file())
                else {
                    continue;
                };
                module.to_path_buf()
            }
        };
        let ordinary_gradle_test = gradle && types == "()V";
        let legacy = if (types.is_empty() || ordinary_gradle_test) && legacy.strip_suffix("()") == Some(method.as_str()) {
            method.clone()
        } else {
            legacy.clone()
        };
        groups
            .entry((group, class.clone()))
            .or_default()
            .push(Event {
                method: method.clone(),
                descriptor: if ordinary_gradle_test { Some("()V") } else { value_source_descriptor(types) },
                legacy,
                display: display.clone(),
                outcome: outcome.to_owned(),
            });
    }
    Ok(MethodIndex(groups))
}

fn outcome(case: &Case) -> Option<&'static str> {
    match case.state.as_str() {
        "passed" => Some("success"),
        "failed" | "error" => Some("failure"),
        "skipped" => Some("skipped"),
        _ => None,
    }
}

impl MethodIndex {
    pub fn correlate(
        &self,
        scope: &Path,
        class: &str,
        cases: &[&Case],
    ) -> BTreeMap<String, MethodSource> {
        let Some(events) = self.0.get(&(scope.to_path_buf(), class.to_owned())) else {
            return BTreeMap::new();
        };
        if events.len() != cases.len() {
            return BTreeMap::new();
        }
        let mut counts = BTreeMap::<_, usize>::new();
        for case in cases {
            let Some(state) = outcome(case) else {
                return BTreeMap::new();
            };
            *counts.entry((case.name.as_str(), state)).or_default() += 1;
        }
        let mut interpretations = Vec::new();
        for legacy_names in [true, false] {
            let mut observed = BTreeMap::<_, Vec<_>>::new();
            for event in events {
                let name = if legacy_names {
                    &event.legacy
                } else {
                    &event.display
                };
                observed
                    .entry((name.as_str(), event.outcome.as_str()))
                    .or_default()
                    .push(event);
            }
            if observed.len() == counts.len()
                && counts.iter().all(|(key, count)| {
                    observed
                        .get(key)
                        .is_some_and(|events| events.len() == *count)
                })
            {
                interpretations.push(observed);
            }
        }
        if interpretations.is_empty() {
            return BTreeMap::new();
        }
        cases
            .iter()
            .filter_map(|case| {
                let key = (case.name.as_str(), outcome(case)?);
                let mut candidates = interpretations.iter().flat_map(|group| group[&key].iter());
                let first = *candidates.next()?;
                let descriptor = first.descriptor?;
                if !candidates.all(|event| {
                    event.method == first.method && event.descriptor == Some(descriptor)
                }) {
                    return None;
                }
                Some((
                    case.id.clone(),
                    MethodSource {
                        class_name: class.to_owned(),
                        method_name: first.method.clone(),
                        // Kotlin's ordinary test route takes only the name. The
                        // descriptor is sent for parameterized tests.
                        method_descriptor: (descriptor != "()V").then(|| descriptor.into()),
                        declaring_class_name: Some(class.to_owned()),
                        test_origin: None,
                        declaring_origin: None,
                    },
                ))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn case(name: &str) -> Case {
        Case {
            id: name.into(),
            name: name.into(),
            class_name: "test.Owner".into(),
            state: "passed".into(),
            duration_ms: None,
            detail: String::new(),
            detail_truncated: false,
            method_source: None,
        }
    }

    #[test]
    fn legacy_gradle_scopes_junit_identities_to_fresh_report_rows() {
        use super::super::test_results::Tracker;
        let mut fixture = LaunchFile::create("build.gradle", b"").unwrap();
        let root = fixture.managed_directory().canonicalize().unwrap();
        let tracker = Tracker::prepare(&root, &root, "gradle", &[]);
        let report = root.join("build/test-results/test");
        let other_report = root.join("build/test-results/otherTest");
        let origin = root.join("build/classes/kotlin/test");
        for directory in [&report, &other_report, &origin] {
            fs::create_dir_all(directory).unwrap();
        }
        fs::write(report.join("TEST-test.Owner.xml"), r#"
            <testsuite name="test.Owner" tests="4" failures="1" errors="0">
              <testcase classname="test.Owner" name="second value"><failure/></testcase>
              <testcase classname="test.Owner" name="selected(int)[2]"/>
              <testcase classname="test.Owner" name="ordinary test display label"/>
              <testcase classname="test.Owner" name="factory display label"/>
            </testsuite>"#).unwrap();
        let event = |scope: &Path, method, types, legacy, display, outcome| {
            let fields = [origin.to_str().unwrap(), "test.Owner", method, types, legacy, display, scope.to_str().unwrap()];
            format!("request\t{outcome}\t{}\n", fields.map(|part| STANDARD.encode(part)).join("\t"))
        };
        let selected = event(&report, "selected", "int", "selected(int)[2]", "second value", "failure");
        let decoy = event(&report, "decoy", "java.lang.String", "decoy(String)[1]", "selected(int)[2]", "success");
        let ordinary = event(&report, "ordinary", "()V", "ordinary()", "ordinary test display label", "success");
        let factory = event(&report, "factory", "", "factory()", "factory display label", "success");
        let elsewhere = event(&other_report, "other", "long", "other(long)[1]", "second value", "failure");
        let events = format!("{selected}{decoy}{ordinary}{factory}{elsewhere}");
        let index = parse_scoped(events.as_bytes(), "request", &root, true).unwrap();
        let mut result = tracker.finish("");
        result.correlate_legacy_gradle_junit_methods(&root, &index);
        let cases = &result.suites[0].cases;
        let method = |name| cases.iter().find(|case| case.name == name).unwrap().method_source.as_ref().unwrap();
        assert_eq!(method("second value").method_descriptor.as_deref(), Some("(I)V"));
        assert_eq!(method("selected(int)[2]").method_name, "decoy");
        assert_eq!(method("ordinary test display label").method_name, "ordinary");
        assert!(method("ordinary test display label").method_descriptor.is_none());
        assert!(cases.iter().find(|case| case.name == "factory display label").unwrap().method_source.is_none());
        assert_eq!(result.failed_selections().unwrap(), ["test.Owner#selected"]);

        let incomplete = parse_scoped(selected.as_bytes(), "request", &root, true).unwrap();
        result.correlate_legacy_gradle_junit_methods(&root, &incomplete);
        assert!(result.suites[0].cases.iter().all(|case| case.method_source.is_none()));
        assert!(parse_scoped(events.as_bytes(), "other request", &root, true).is_err());
    }

    #[test]
    fn integration_rows_use_both_fresh_report_sets_without_publishing_unit_results() {
        use super::super::test_results::Tracker;
        let mut fixture = LaunchFile::create("pom.xml", b"<project/>").unwrap();
        let root = fixture.managed_directory();
        let unit = Tracker::prepare(root, root, "maven", &[]);
        let integration =
            Tracker::prepare_for_operation(root, root, "maven", &[], "integration-test");
        let index = MethodIndex(BTreeMap::from([(
            (root.to_path_buf(), "test.Owner".into()),
            vec![
                Event {
                    method: "selected".into(),
                    descriptor: Some("(I)V"),
                    legacy: "selected(int)[1]".into(),
                    display: "shared label".into(),
                    outcome: "failure".into(),
                },
                Event {
                    method: "control".into(),
                    descriptor: None,
                    legacy: "control".into(),
                    display: "shared label".into(),
                    outcome: "success".into(),
                },
            ],
        )]));
        for (directory, name, failures, detail) in [
            ("surefire-reports", "control", 0, ""),
            ("failsafe-reports", "selected(int)[1]", 1, "<failure/>"),
        ] {
            let path = root.join("target").join(directory);
            fs::create_dir_all(&path).unwrap();
            fs::write(path.join("TEST-test.Owner.xml"), format!(
                r#"<testsuite name="test.Owner" tests="1" failures="{failures}" errors="0"><testcase classname="test.Owner" name="{name}">{detail}</testcase></testsuite>"#
            )).unwrap();
        }
        let mut result = integration.finish("");
        result.correlate_maven_methods(&index, None);
        assert!(result.suites[0].cases[0].method_source.is_none());
        assert_eq!(result.failed_selections().unwrap(), ["test.Owner"]);
        result.correlate_maven_methods(&index, Some(&unit.finish("")));
        assert_eq!(result.summary.total, 1);
        assert_eq!(result.failed_selections().unwrap(), ["test.Owner#selected"]);
        assert!(result.can_rerun_failed);
        assert_eq!(result.rerun_selections[0].method_name.as_deref(), Some("selected"));
        assert_eq!(
            result.suites[0].cases[0]
                .method_source
                .as_ref()
                .unwrap()
                .method_name,
            "selected"
        );
        fs::write(
            root.join("target/surefire-reports/TEST-test.Owner.xml"),
            "malformed",
        )
        .unwrap();
        let mut result = integration.finish("");
        result.correlate_maven_methods(&index, Some(&unit.finish("")));
        assert!(result.suites[0].cases[0].method_source.is_none());
        assert_eq!(result.failed_selections().unwrap(), ["test.Owner"]);
    }

    #[test]
    fn separates_identical_display_names_using_the_runner_legacy_names() {
        let module = PathBuf::from("module");
        let index = MethodIndex(BTreeMap::from([(
            (module.clone(), "test.Owner".into()),
            vec![
                Event {
                    method: "selected".into(),
                    descriptor: Some("(I)V"),
                    legacy: "selected(int)[1]".into(),
                    display: "shared label".into(),
                    outcome: "success".into(),
                },
                Event {
                    method: "decoy".into(),
                    descriptor: None,
                    legacy: "decoy".into(),
                    display: "shared label".into(),
                    outcome: "success".into(),
                },
            ],
        )]));
        let selected = case("selected(int)[1]");
        let decoy = case("decoy");
        let legacy = index.correlate(&module, "test.Owner", &[&selected, &decoy]);
        assert_eq!(legacy.len(), 1);
        assert_eq!(legacy[&selected.id].method_name, "selected");
        assert_eq!(
            legacy[&selected.id].method_descriptor.as_deref(),
            Some("(I)V")
        );
        let first = case("shared label");
        let mut second = case("shared label");
        second.id = "second".into();
        assert!(index
            .correlate(&module, "test.Owner", &[&first, &second])
            .is_empty());
        assert!(index
            .correlate(&module, "test.Owner", &[&selected])
            .is_empty());
        assert!(index
            .correlate(Path::new("other"), "test.Owner", &[&selected, &decoy])
            .is_empty());
    }
}
