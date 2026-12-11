package org.ide.testing;

import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.channels.FileLock;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.util.Base64;
import org.junit.platform.engine.TestExecutionResult;
import org.junit.platform.engine.support.descriptor.MethodSource;
import org.junit.platform.launcher.TestExecutionListener;
import org.junit.platform.launcher.TestIdentifier;

/** Emits method identities from the JUnit Platform in the test JVM. */
public final class IdeMavenTestMethodListener implements TestExecutionListener {
    private static final long BYTE_LIMIT = 2L * 1024 * 1024;

    @Override public void executionFinished(TestIdentifier test, TestExecutionResult result) {
        switch (result.getStatus().name()) {
            case "SUCCESSFUL": record(test, "success"); break;
            case "FAILED": record(test, "failure"); break;
            case "ABORTED": record(test, "skipped"); break;
            default: break;
        }
    }

    @Override public void executionSkipped(TestIdentifier test, String reason) {
        record(test, "skipped");
    }

    private static synchronized void record(TestIdentifier test, String outcome) {
        try {
            String report = System.getProperty("ide.gradle.test.methods.report");
            String prefix = report == null ? "ide.maven.test.methods" : "ide.gradle.test.methods";
            String destination = System.getProperty(prefix);
            String request = System.getProperty(prefix + ".request");
            if (destination == null || request == null || !test.isTest()) return;
            Object source = test.getSource().orElse(null);
            if (!(source instanceof MethodSource)) return;
            MethodSource method = (MethodSource) source;
            Class<?> type = method.getJavaClass();
            java.security.CodeSource code = type.getProtectionDomain().getCodeSource();
            if (code == null || code.getLocation() == null || !"file".equals(code.getLocation().getProtocol())) return;
            Path origin = Paths.get(code.getLocation().toURI()).toRealPath();
            String parameterTypes = method.getMethodParameterTypes();
            if (report != null && parameterTypes.isEmpty() && isOrdinaryJupiterMethod(method)) {
                parameterTypes = "()V";
            }
            String scope = report == null ? "" : "\t" + encode(report);
            byte[] line = (request + "\t" + outcome + "\t" + String.join("\t",
                encode(origin.toString()), encode(method.getClassName()), encode(method.getMethodName()),
                encode(parameterTypes), encode(test.getLegacyReportingName()),
                encode(test.getDisplayName())) + scope + "\n").getBytes(StandardCharsets.US_ASCII);
            if (line.length > 32768) return;
            // Test forks contribute to the same bounded file.
            try (FileChannel file = FileChannel.open(Paths.get(destination), StandardOpenOption.WRITE);
                 FileLock lock = file.lock()) {
                long end = file.size();
                if (end + line.length > BYTE_LIMIT) return;
                file.position(end);
                ByteBuffer buffer = ByteBuffer.wrap(line);
                while (buffer.hasRemaining()) file.write(buffer);
            }
        } catch (Exception ignored) {
            // Metadata is optional and cannot change the test outcome.
        } catch (LinkageError ignored) { }
    }

    private static boolean isOrdinaryJupiterMethod(MethodSource source) {
        try {
            java.lang.reflect.Method method = source.getJavaMethod();
            if (method.getDeclaringClass() != source.getJavaClass()
                    || method.getParameterCount() != 0 || method.getReturnType() != Void.TYPE) return false;
            for (java.lang.annotation.Annotation annotation : method.getDeclaredAnnotations()) {
                if (annotation.annotationType().getName().equals("org.junit.jupiter.api.Test")) return true;
            }
        } catch (Exception | LinkageError ignored) { }
        return false;
    }

    private static String encode(String text) {
        return Base64.getEncoder().encodeToString(text.getBytes(StandardCharsets.UTF_8));
    }
}
