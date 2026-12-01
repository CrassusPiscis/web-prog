package com.example.webprog.service;

import com.example.webprog.dto.StudentChangedEvent;
import com.example.webprog.dto.StudentResponse;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import java.time.Instant;
import java.util.UUID;

/** Application service: describes a student change, without SQL or HTTP. */
@Service
public class StudentEvents {
    private final StudentRevisionService revisions;
    private final ApplicationEventPublisher publisher;

    public StudentEvents(StudentRevisionService revisions, ApplicationEventPublisher publisher) {
        this.revisions = revisions;
        this.publisher = publisher;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void record(String action, StudentResponse student) {
        long revision = revisions.advance();
        var auth = SecurityContextHolder.getContext().getAuthentication();
        String actor = auth == null ? "system" : auth.getName();
        publisher.publishEvent(new StudentChangedEvent(UUID.randomUUID().toString(), revision, action,
                student.id(), student.fullName(), actor, Instant.now().toString()));
    }
}
