package com.example.webprog;

import com.example.webprog.dto.StudentChangedEvent;
import com.example.webprog.dto.StudentResponse;
import com.example.webprog.integration.*;
import com.example.webprog.service.StudentEvents;
import com.example.webprog.service.StudentRevisionService;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.support.*;
import org.springframework.transaction.TransactionDefinition;
import org.mockito.ArgumentCaptor;
import tools.jackson.databind.json.JsonMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class StudentEventTests {
    private static StudentChangedEvent event() {
        return new StudentChangedEvent(UUID.randomUUID().toString(), 9, "created", 1, "Иван", "admin", "2026-12-01T10:00:00Z");
    }
    @Configuration
    @EnableTransactionManagement
    static class Config {}

    // Real Spring transaction synchronization without requiring a test database.
    static class TestTransactionManager extends AbstractPlatformTransactionManager {
        protected Object doGetTransaction() { return new Object(); }
        protected void doBegin(Object tx, TransactionDefinition def) {}
        protected void doCommit(DefaultTransactionStatus status) {}
        protected void doRollback(DefaultTransactionStatus status) {}
    }
    @Test
    void listenerDispatchesOnlyCommittedEventsIncludingEveryEventInABatch() {
        var delivery = mock(StudentEventDelivery.class);
        try (var context = new AnnotationConfigApplicationContext()) {
            context.register(Config.class);
            context.registerBean(StudentEventDelivery.class, () -> delivery);
            context.registerBean(StudentEventListener.class);
            context.refresh();
            var tx = new TransactionTemplate(new TestTransactionManager());
            var first = event(); var second = event(); var rolledBack = event();
            tx.executeWithoutResult(status -> {
                context.publishEvent(first); context.publishEvent(second);
                verify(delivery, never()).submit(any());
            });
            verify(delivery).submit(first); verify(delivery).submit(second);
            tx.executeWithoutResult(status -> { context.publishEvent(rolledBack); status.setRollbackOnly(); });
            context.publishEvent(event()); // No transaction: do not deliver an uncommitted fact.
            verify(delivery, times(2)).submit(any());
            verify(delivery, never()).submit(rolledBack);
        }
    }
    @Test
    void serviceCapturesIdentityAndVersionWithoutSqlOrHttp() {
        var revisions = mock(StudentRevisionService.class);
        var publisher = mock(ApplicationEventPublisher.class);
        when(revisions.advance()).thenReturn(12L);
        var service = new StudentEvents(revisions, publisher);
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken("teacher", null, List.of()));
        try {
            service.record("updated", new StudentResponse(7L, "Иван", "P3320", 123L, "2", 4, LocalDate.now(), false, ""));
            var argument = ArgumentCaptor.forClass(StudentChangedEvent.class);
            verify(publisher).publishEvent(argument.capture());
            assertEquals("teacher", argument.getValue().actor());
            assertEquals(12L, argument.getValue().revision());
            assertEquals(7L, argument.getValue().studentId());
            assertDoesNotThrow(() -> UUID.fromString(argument.getValue().eventId()));
        } finally { SecurityContextHolder.clearContext(); }
    }
    @Test
    void retriesHttpWithTheSameEventIdAndServiceCredential() throws Exception {
        var calls = new CopyOnWriteArrayList<String>();
        var tokens = new CopyOnWriteArrayList<String>();
        var received = new CountDownLatch(2);
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/internal/student-events", exchange -> {
            calls.add(new String(exchange.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
            tokens.add(exchange.getRequestHeaders().getFirst("X-Service-Token"));
            exchange.sendResponseHeaders(calls.size() == 1 ? 503 : 204, -1);
            exchange.close(); received.countDown();
        });
        server.start();
        var client = new StudentEventClient("http://127.0.0.1:" + server.getAddress().getPort(), "service-test", new JsonMapper());
        var delivery = new StudentEventDelivery(client);
        try {
            delivery.submit(event());
            assertTrue(received.await(10, TimeUnit.SECONDS));
            assertEquals(calls.get(0), calls.get(1));
            assertEquals(List.of("service-test", "service-test"), tokens);
        } finally { delivery.close(); server.stop(0); }
    }
}
