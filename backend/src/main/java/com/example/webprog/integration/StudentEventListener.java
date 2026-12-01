package com.example.webprog.integration;

import com.example.webprog.dto.StudentChangedEvent;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
public class StudentEventListener {
    private final StudentEventDelivery delivery;
    public StudentEventListener(StudentEventDelivery delivery) { this.delivery = delivery; }

    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void afterCommit(StudentChangedEvent event) { delivery.submit(event); }
}
