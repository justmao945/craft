package app.craft.android.agent;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import androidx.test.ext.junit.runners.AndroidJUnit4;

import com.getcapacitor.JSObject;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** The native stream must always settle its page request, including failures before registration. */
@RunWith(AndroidJUnit4.class)
public final class CraftModelPluginTest {
    private static final String ENDPOINT = "https://example.invalid/chat";
    private static final String AUTH = "Bearer test-only";
    private static final String BODY = "{}";

    @Test
    public void errorBeforeConnectionRegistrationSettlesWithErrorEvent() throws Exception {
        BlockingQueue<JSObject> events = new LinkedBlockingQueue<>();
        CraftModelPlugin plugin = new CraftModelPlugin(
                endpoint -> { throw new IOException("connect failed before registration"); },
                Runnable::run,
                events::add);
        try {
            plugin.startStream("pre-connect", ENDPOINT, AUTH, BODY, new JSObject(), 1_000, 1_000);
            JSObject event = events.poll(5, TimeUnit.SECONDS);
            assertNotNull("pre-connect failure must deliver a terminal event", event);
            assertEquals("error", event.getString("kind"));
            assertEquals("pre-connect", event.getString("id"));
            assertTrue(event.getString("message").contains("connect failed before registration"));
            assertNull(events.poll(150, TimeUnit.MILLISECONDS));
        } finally {
            plugin.handleOnDestroy();
        }
    }

    @Test
    public void errorAfterResponseHeadersSettlesAfterOpen() throws Exception {
        BlockingQueue<JSObject> events = new LinkedBlockingQueue<>();
        FakeConnection connection = new FakeConnection(200, new FailingStream());
        CraftModelPlugin plugin = new CraftModelPlugin(
                endpoint -> connection,
                Runnable::run,
                events::add);
        try {
            plugin.startStream("mid-stream", ENDPOINT, AUTH, BODY, new JSObject(), 1_000, 1_000);
            List<JSObject> received = collectThroughError(events);
            assertEquals("open", received.get(0).getString("kind"));
            assertEquals(Integer.valueOf(200), received.get(0).getInteger("status"));
            JSObject last = received.get(received.size() - 1);
            assertEquals("error", last.getString("kind"));
            assertEquals("mid-stream", last.getString("id"));
            assertTrue(last.getString("message").contains("Software caused connection abort"));
            assertNull("a failed stream must not also report done", events.poll(150, TimeUnit.MILLISECONDS));
            assertTrue(connection.awaitDisconnected());
        } finally {
            plugin.handleOnDestroy();
        }
    }

    @Test
    public void cancelSuppressesErrorEventAndDisconnects() throws Exception {
        BlockingQueue<JSObject> events = new LinkedBlockingQueue<>();
        BlockingStream blocked = new BlockingStream();
        FakeConnection connection = new FakeConnection(200, blocked);
        CraftModelPlugin plugin = new CraftModelPlugin(
                endpoint -> connection,
                Runnable::run,
                events::add);
        try {
            plugin.startStream("cancelled-stream", ENDPOINT, AUTH, BODY, new JSObject(), 1_000, 1_000);
            JSObject open = events.poll(5, TimeUnit.SECONDS);
            assertNotNull(open);
            assertEquals("open", open.getString("kind"));
            plugin.cancelStream("cancelled-stream");
            assertTrue(connection.awaitDisconnected());
            assertNull("cancel must suppress the socket error event", events.poll(300, TimeUnit.MILLISECONDS));
        } finally {
            plugin.handleOnDestroy();
        }
    }

    @Test
    public void cancelDuringConnectSendsNothingAndDisconnectsLateConnection() throws Exception {
        BlockingQueue<JSObject> events = new LinkedBlockingQueue<>();
        CountDownLatch entered = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        FakeConnection connection = new FakeConnection(200, new FailingStream());
        CraftModelPlugin plugin = new CraftModelPlugin(
                endpoint -> {
                    entered.countDown();
                    assertTrue(release.await(5, TimeUnit.SECONDS));
                    return connection;
                },
                Runnable::run,
                events::add);
        try {
            plugin.startStream("cancelled-connect", ENDPOINT, AUTH, BODY, new JSObject(), 1_000, 1_000);
            assertTrue(entered.await(5, TimeUnit.SECONDS));
            plugin.cancelStream("cancelled-connect");
            release.countDown();
            assertTrue(connection.awaitDisconnected());
            assertNull("a connect cancelled before open must send no event", events.poll(300, TimeUnit.MILLISECONDS));
        } finally {
            plugin.handleOnDestroy();
        }
    }

    private static List<JSObject> collectThroughError(BlockingQueue<JSObject> events) throws InterruptedException {
        List<JSObject> received = new ArrayList<>();
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (System.nanoTime() < deadline) {
            JSObject event = events.poll(50, TimeUnit.MILLISECONDS);
            if (event == null) continue;
            received.add(event);
            if ("error".equals(event.getString("kind"))) return received;
        }
        throw new AssertionError("Timed out waiting for terminal event; got " + received.size());
    }

    private static final class FakeConnection extends HttpURLConnection {
        private final int status;
        private final InputStream input;
        final AtomicBoolean disconnected = new AtomicBoolean();
        private final CountDownLatch disconnectedLatch = new CountDownLatch(1);

        FakeConnection(int status, InputStream input) {
            super(url());
            this.status = status;
            this.input = input;
        }

        private static URL url() {
            try {
                return new URL(ENDPOINT);
            } catch (Exception error) {
                throw new AssertionError(error);
            }
        }

        @Override
        public void disconnect() {
            disconnected.set(true);
            disconnectedLatch.countDown();
            if (input instanceof BlockingStream) ((BlockingStream) input).release();
        }

        boolean awaitDisconnected() throws InterruptedException {
            return disconnectedLatch.await(5, TimeUnit.SECONDS);
        }

        @Override
        public boolean usingProxy() {
            return false;
        }

        @Override
        public void connect() {
        }

        @Override
        public int getResponseCode() {
            return status;
        }

        @Override
        public InputStream getInputStream() {
            return input;
        }

        @Override
        public OutputStream getOutputStream() {
            return new ByteArrayOutputStream();
        }
    }

    /** Yields one complete SSE data line before throwing a transport error. */
    private static final class FailingStream extends InputStream {
        private final byte[] data = "data: {\"choices\":[{\"delta\":{\"content\":\"hi\"}}]}\n"
                .getBytes(StandardCharsets.UTF_8);
        private int offset;

        @Override
        public int read() throws IOException {
            if (offset < data.length) return data[offset++] & 0xff;
            throw new SocketException("Software caused connection abort");
        }

        @Override
        public int read(byte[] buffer, int start, int length) throws IOException {
            if (offset < data.length) {
                int count = Math.min(length, data.length - offset);
                System.arraycopy(data, offset, buffer, start, count);
                offset += count;
                return count;
            }
            throw new SocketException("Software caused connection abort");
        }
    }

    private static final class BlockingStream extends InputStream {
        private final CountDownLatch released = new CountDownLatch(1);

        void release() {
            released.countDown();
        }

        @Override
        public int read() throws IOException {
            try {
                if (!released.await(5, TimeUnit.SECONDS)) throw new IOException("test timed out");
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                throw new IOException("interrupted");
            }
            throw new SocketException("Software caused connection abort");
        }
    }
}
