/** A small Maven reactor with no annotation processors or generated sources. */
export function javaOpenSignatureProject(): Record<string, string> {
  return {
    "pom.xml": `<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion><groupId>fixture</groupId><artifactId>root</artifactId>
  <version>1</version><packaging>pom</packaging><modules><module>app</module></modules>
  <properties><maven.compiler.release>17</maven.compiler.release></properties>
  <build><pluginManagement><plugins><plugin><artifactId>maven-compiler-plugin</artifactId>
    <version>3.14.1</version></plugin></plugins></pluginManagement></build>
</project>\n`,
    "app/pom.xml": `<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion><parent><groupId>fixture</groupId><artifactId>root</artifactId>
    <version>1</version></parent><artifactId>app</artifactId>
  <dependencies><dependency><groupId>junit</groupId><artifactId>junit</artifactId>
    <version>4.13.2</version><scope>test</scope></dependency></dependencies>
</project>\n`,
  };
}
