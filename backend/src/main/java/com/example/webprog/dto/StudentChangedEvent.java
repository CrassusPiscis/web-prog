package com.example.webprog.dto;

/** An immutable fact captured inside the student transaction, delivered after commit. */
public record StudentChangedEvent(
        String eventId, long revision, String action, long studentId,
        String studentName, String actor, String createdAt
) {}
