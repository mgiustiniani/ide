use std::path::Path;

use super::{
    filesystem, gradle_root_project_name, gradle_script_path, wrapper_note, write_new_file,
    BuildSystem, CreateRequest, GradleDsl, ProjectLayout,
};

const KOTLIN_VERSION: &str = "2.0.21";
pub(super) const GRADLE_VERSION: &str = "8.10.2";
pub(super) const GRADLE_SHA256: &str =
    "31c55713e40233a8303827ceb42ca48a47267a0ad4bab9177123121e71524c26";

pub(super) fn validate_settings(request: &CreateRequest) -> Result<(), String> {
    if request.java_release != 21 {
        return Err("The Kotlin/JVM starter uses JDK 21. Choose Java 21 for this project.".into());
    }
    const KOTLIN_KEYWORDS: &[&str] = &["as", "fun", "in", "is", "object", "typealias", "val"];
    if request
        .package_name
        .split('.')
        .any(|part| KOTLIN_KEYWORDS.contains(&part))
    {
        return Err("The package name cannot contain Kotlin keywords.".into());
    }
    Ok(())
}

pub(super) fn write_contents(root: &Path, request: &CreateRequest) -> Result<(), String> {
    let multi = matches!(request.layout, ProjectLayout::MultiModule);
    if multi {
        let app = root.join("app");
        let library = root.join("library");
        filesystem::create_directory(&app).map_err(|error| error.to_string())?;
        filesystem::create_directory(&library).map_err(|error| error.to_string())?;
        write_reactor(root, request)?;
        let library_id = format!("{}-library", request.artifact_id);
        write_module(&library, request, &library_id, Module::Library)?;
        write_module(
            &app,
            request,
            &format!("{}-app", request.artifact_id),
            Module::DependentApp(&library_id),
        )?;
    } else {
        write_module(root, request, &request.artifact_id, Module::StandaloneApp)?;
    }
    let (ignore, test_command, launch, wrapper) = match request.build_system {
        BuildSystem::Maven => (
            "target/\n",
            "./mvnw test",
            "choose the application module in Java Run to discover and run its main".to_owned(),
            wrapper_note(BuildSystem::Maven).to_owned(),
        ),
        BuildSystem::Gradle => (
            "build/\n.gradle/\n.kotlin/\n",
            "./gradlew test",
            format!(
                "run `./gradlew {}` to launch it",
                if multi { ":app:run" } else { "run" }
            ),
            format!(
                "The wrapper downloads Gradle {GRADLE_VERSION} and verifies its SHA-256 checksum."
            ),
        ),
    };
    write_new_file(
        &root.join(".gitignore"),
        format!("{ignore}.idea/\n*.iml\n").as_bytes(),
    )?;
    write_new_file(
        &root.join("README.md"),
        format!(
            "# {}\n\nA Kotlin/JVM {KOTLIN_VERSION} application. Set `JAVA_HOME` to a JDK 21 installation.\n\nRun `{test_command}` to compile and test the project, then {launch}. Use the matching `.cmd` or `.bat` wrapper on Windows. The main class is `{}.AppKt`. {wrapper}\n",
            request.artifact_id, request.package_name,
        )
        .as_bytes(),
    )
}

#[derive(Clone, Copy)]
enum Module<'a> {
    StandaloneApp,
    DependentApp(&'a str),
    Library,
}

fn write_module(
    root: &Path,
    request: &CreateRequest,
    artifact: &str,
    module: Module<'_>,
) -> Result<(), String> {
    let package = &request.package_name;
    let greeting = format!("Hello from {}!", request.artifact_id);
    let (file, source, test_file, test) = match module {
        Module::StandaloneApp | Module::DependentApp(_) => {
            let expression = if matches!(module, Module::DependentApp(_)) { "greeting()".to_owned() }
                else { format!("\"{greeting}\"") };
            (
                "App.kt",
                format!("package {package}\n\nfun message(): String = {expression}\n\nfun main() {{\n    println(message())\n}}\n"),
                "AppTest.kt",
                format!("package {package}\n\nimport org.junit.Assert.assertEquals\nimport org.junit.Test\n\nclass AppTest {{\n    @Test\n    fun returnsGreeting() {{\n        assertEquals(\"{greeting}\", message())\n    }}\n}}\n"),
            )
        }
        Module::Library => (
            "Greeting.kt",
            format!("package {package}\n\nfun greeting(): String = \"{greeting}\"\n"),
            "GreetingTest.kt",
            format!("package {package}\n\nimport org.junit.Assert.assertEquals\nimport org.junit.Test\n\nclass GreetingTest {{\n    @Test\n    fun returnsGreeting() {{\n        assertEquals(\"{greeting}\", greeting())\n    }}\n}}\n"),
        ),
    };
    let package_path = package.replace('.', "/");
    for (folder, name, contents) in [
        ("src/main/kotlin", file, source),
        ("src/test/kotlin", test_file, test),
    ] {
        let directory = root.join(folder).join(&package_path);
        filesystem::create_directories(root, &directory)
            .map_err(|error| format!("Cannot create Kotlin source folder: {error}"))?;
        write_new_file(&directory.join(name), contents.as_bytes())?;
    }

    match request.build_system {
        BuildSystem::Maven => write_new_file(
            &root.join("pom.xml"),
            maven_module(request, artifact, module).as_bytes(),
        ),
        BuildSystem::Gradle => {
            if matches!(module, Module::StandaloneApp) {
                write_new_file(
                    &gradle_script_path(root, "settings", request.gradle_dsl),
                    gradle_root_project_name(request).as_bytes(),
                )?;
            }
            write_new_file(
                &gradle_script_path(root, "build", request.gradle_dsl),
                gradle_module(request, module).as_bytes(),
            )
        }
    }
}

fn maven_project(group: &str, artifact: &str) -> String {
    format!(
        r#"<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>{group}</groupId>
  <artifactId>{artifact}</artifactId>
  <version>1.0.0-SNAPSHOT</version>
"#
    )
}

fn maven_module(request: &CreateRequest, artifact: &str, module: Module<'_>) -> String {
    let project = maven_project(&request.group_id, artifact);
    let dependency = match module {
        Module::DependentApp(library) => format!(
            "    <dependency><groupId>{}</groupId><artifactId>{library}</artifactId><version>${{project.version}}</version></dependency>\n",
            request.group_id,
        ),
        _ => String::new(),
    };
    format!(
        r#"{project}  <properties>
    <kotlin.version>{KOTLIN_VERSION}</kotlin.version>
    <maven.compiler.release>21</maven.compiler.release>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>
  <dependencies>
{dependency}    <dependency>
      <groupId>org.jetbrains.kotlin</groupId>
      <artifactId>kotlin-stdlib</artifactId>
      <version>${{kotlin.version}}</version>
    </dependency>
    <dependency>
      <groupId>junit</groupId>
      <artifactId>junit</artifactId>
      <version>4.13.2</version>
      <scope>test</scope>
    </dependency>
  </dependencies>
  <build>
    <plugins>
      <plugin>
        <groupId>org.jetbrains.kotlin</groupId>
        <artifactId>kotlin-maven-plugin</artifactId>
        <version>${{kotlin.version}}</version>
        <configuration><jvmTarget>${{maven.compiler.release}}</jvmTarget></configuration>
        <executions>
          <execution>
            <id>kotlin-compile</id><phase>process-sources</phase><goals><goal>compile</goal></goals>
            <configuration><sourceDirs>
              <sourceDir>${{project.basedir}}/src/main/kotlin</sourceDir>
              <sourceDir>${{project.basedir}}/src/main/java</sourceDir>
            </sourceDirs></configuration>
          </execution>
          <execution>
            <id>kotlin-test-compile</id><phase>process-test-sources</phase><goals><goal>test-compile</goal></goals>
            <configuration><sourceDirs>
              <sourceDir>${{project.basedir}}/src/test/kotlin</sourceDir>
              <sourceDir>${{project.basedir}}/src/test/java</sourceDir>
            </sourceDirs></configuration>
          </execution>
        </executions>
      </plugin>
      <plugin>
        <groupId>org.apache.maven.plugins</groupId>
        <artifactId>maven-compiler-plugin</artifactId>
        <version>3.14.1</version>
      </plugin>
      <plugin>
        <groupId>org.apache.maven.plugins</groupId>
        <artifactId>maven-surefire-plugin</artifactId>
        <version>3.5.4</version>
      </plugin>
    </plugins>
  </build>
</project>
"#
    )
}

fn gradle_plugin(dsl: GradleDsl, versioned: bool) -> String {
    let plugin = match dsl {
        GradleDsl::Groovy => "id 'org.jetbrains.kotlin.jvm'",
        GradleDsl::Kotlin => "kotlin(\"jvm\")",
    };
    match (dsl, versioned) {
        (_, false) => plugin.to_owned(),
        (GradleDsl::Groovy, true) => format!("{plugin} version '{KOTLIN_VERSION}'"),
        (GradleDsl::Kotlin, true) => format!("{plugin} version \"{KOTLIN_VERSION}\""),
    }
}

fn gradle_module(request: &CreateRequest, module: Module<'_>) -> String {
    let dsl = request.gradle_dsl;
    let plugin = gradle_plugin(dsl, matches!(module, Module::StandaloneApp));
    let group = &request.group_id;
    let package = &request.package_name;
    let application = match (module, dsl) {
        (Module::Library, _) => "",
        (_, GradleDsl::Groovy) => "\n    id 'application'",
        (_, GradleDsl::Kotlin) => "\n    application",
    };
    match dsl {
        GradleDsl::Groovy => {
            let dependency = if matches!(module, Module::DependentApp(_)) {
                "    implementation project(':library')\n"
            } else {
                ""
            };
            let entry = if application.is_empty() {
                String::new()
            } else {
                format!("\napplication {{\n    mainClass = '{package}.AppKt'\n}}\n")
            };
            format!(
                "plugins {{\n    {plugin}{application}\n}}\n\ngroup = '{group}'\nversion = '1.0.0-SNAPSHOT'\n\nrepositories {{\n    mavenCentral()\n}}\n\ndependencies {{\n{dependency}    testImplementation 'junit:junit:4.13.2'\n}}\n\nkotlin {{\n    jvmToolchain(21)\n}}\n{entry}"
            )
        }
        GradleDsl::Kotlin => {
            let dependency = if matches!(module, Module::DependentApp(_)) {
                "    implementation(project(\":library\"))\n"
            } else {
                ""
            };
            let entry = if application.is_empty() {
                String::new()
            } else {
                format!("\napplication {{\n    mainClass.set(\"{package}.AppKt\")\n}}\n")
            };
            format!(
                "plugins {{\n    {plugin}{application}\n}}\n\ngroup = \"{group}\"\nversion = \"1.0.0-SNAPSHOT\"\n\nrepositories {{\n    mavenCentral()\n}}\n\ndependencies {{\n{dependency}    testImplementation(\"junit:junit:4.13.2\")\n}}\n\nkotlin {{\n    jvmToolchain(21)\n}}\n{entry}"
            )
        }
    }
}

fn write_reactor(root: &Path, request: &CreateRequest) -> Result<(), String> {
    match request.build_system {
        BuildSystem::Maven => {
            let project = maven_project(&request.group_id, &request.artifact_id);
            let pom = format!("{project}  <packaging>pom</packaging>\n  <modules>\n    <module>library</module>\n    <module>app</module>\n  </modules>\n</project>\n");
            write_new_file(&root.join("pom.xml"), pom.as_bytes())
        }
        BuildSystem::Gradle => {
            let dsl = request.gradle_dsl;
            let modules = match dsl {
                GradleDsl::Groovy => "include 'library', 'app'\n",
                GradleDsl::Kotlin => "include(\"library\", \"app\")\n",
            };
            let settings = format!("{}{modules}", gradle_root_project_name(request));
            let build = format!(
                "plugins {{\n    {} apply false\n}}\n",
                gradle_plugin(dsl, true)
            );
            write_new_file(
                &gradle_script_path(root, "settings", dsl),
                settings.as_bytes(),
            )?;
            write_new_file(&gradle_script_path(root, "build", dsl), build.as_bytes())
        }
    }
}
