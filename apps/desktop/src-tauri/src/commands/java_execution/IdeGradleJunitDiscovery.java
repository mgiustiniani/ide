import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.channels.FileLock;
import java.nio.charset.StandardCharsets;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.util.Base64;
import org.junit.platform.engine.support.descriptor.MethodSource;
import org.junit.platform.launcher.LauncherInterceptor;
import org.junit.platform.launcher.TestIdentifier;
import org.junit.platform.launcher.TestPlan;

/** Records the method sources in the filtered JUnit plan used by Gradle's dry-run. */
public final class IdeGradleJunitDiscovery implements LauncherInterceptor {
    private static final int LIMIT = 2 * 1024 * 1024;

    @Override public <T> T intercept(Invocation<T> invocation) {
        T result = invocation.proceed();
        if (result instanceof TestPlan) {
            try {
                record((TestPlan) result);
            } catch (Exception | LinkageError ignored) {
                // Gradle's original dry-run events remain available.
            }
        }
        return result;
    }

    @Override public void close() {}

    private static synchronized void record(TestPlan plan) throws Exception {
        String path = System.getProperty("ide.gradle.junit.discovery.file");
        String request = System.getProperty("ide.gradle.junit.discovery.request");
        if (path == null || request == null) return;
        StringBuilder rows = new StringBuilder();
        int visited = 0;
        boolean limited = false;
        roots:
        for (TestIdentifier root : plan.getRoots()) {
            if (!root.getUniqueId().equals("[engine:junit-jupiter]")) continue;
            for (TestIdentifier node : plan.getDescendants(root)) {
                if (++visited > 10000) {
                    limited = true;
                    break roots;
                }
                Object source = node.getSource().orElse(null);
                if (!(source instanceof MethodSource)) continue;
                MethodSource method = (MethodSource) source;
                rows.append(request).append('\t')
                    .append(encode(method.getClassName())).append('\t')
                    .append(encode(method.getMethodName())).append('\t')
                    .append(encode(node.getDisplayName())).append('\t')
                    .append(encode(node.getLegacyReportingName())).append('\t')
                    .append(encode(method.getMethodParameterTypes())).append('\n');
                if (rows.length() >= LIMIT - 1024) {
                    limited = true;
                    break roots;
                }
            }
        }
        if (rows.length() == 0 && !limited) return;
        byte[] refused = (request + "\tlimit\n").getBytes(StandardCharsets.US_ASCII);
        byte[] bytes = rows.toString().getBytes(StandardCharsets.US_ASCII);
        try (FileChannel file = FileChannel.open(Paths.get(path), StandardOpenOption.WRITE);
             FileLock lock = file.lock()) {
            long end = file.size();
            if (end + refused.length > LIMIT) return;
            if (limited || end + bytes.length > LIMIT - refused.length) bytes = refused;
            file.position(end);
            ByteBuffer buffer = ByteBuffer.wrap(bytes);
            while (buffer.hasRemaining()) file.write(buffer);
        }
    }

    private static String encode(String text) {
        return Base64.getEncoder().encodeToString(text.getBytes(StandardCharsets.UTF_8));
    }
}
