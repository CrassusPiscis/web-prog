package com.example.webprog.integration;

import com.example.webprog.dto.StudentChangedEvent;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** Best-effort retries in RAM. No event table, file or durable outbox in Java. */
@Component
public class StudentEventDelivery {
    private static final Logger log = LoggerFactory.getLogger(StudentEventDelivery.class);
    private final StudentEventClient client;
    private final BlockingQueue<StudentChangedEvent> pending = new LinkedBlockingQueue<>(10000);
    private final AtomicBoolean scheduled = new AtomicBoolean();
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor(task -> {
        var thread = new Thread(task, "student-event-delivery");
        thread.setDaemon(true);
        return thread;
    });
    private volatile boolean closed;
    private boolean unavailable;

    public StudentEventDelivery(StudentEventClient client) { this.client = client; }

    public void submit(StudentChangedEvent event) {
        if (closed || !pending.offer(event)) {
            // The student has already committed; never pretend the CRUD failed.
            log.error("Event {} could not be queued: delivery closed or RAM queue full", event.eventId());
            return;
        }
        schedule();
    }
    private void schedule() {
        if (!closed && scheduled.compareAndSet(false, true)) {
            try { worker.execute(this::drain); }
            catch (RejectedExecutionException ignored) { scheduled.set(false); }
        }
    }
    private void drain() {
        while (!closed) {
            var event = pending.peek();
            if (event == null) break;
            try {
                client.send(event);
                pending.remove();
                if (unavailable) log.info("Node event delivery restored");
                unavailable = false;
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return;
            } catch (Exception error) {
                if (!unavailable) log.warn("Node event delivery unavailable; retrying in RAM: {}", error.toString());
                unavailable = true;
                if (!closed) {
                    try { worker.schedule(this::drain, 2, TimeUnit.SECONDS); }
                    catch (RejectedExecutionException ignored) { scheduled.set(false); }
                }
                return;
            }
        }
        scheduled.set(false);
        if (!pending.isEmpty()) schedule();
    }
    @PreDestroy
    public void close() {
        closed = true;
        worker.shutdownNow();
        if (!pending.isEmpty()) log.warn("Stopping with {} unacknowledged in-memory events; they will not survive restart", pending.size());
    }
}
