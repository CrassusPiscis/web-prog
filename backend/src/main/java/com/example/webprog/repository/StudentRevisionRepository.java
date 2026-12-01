package com.example.webprog.repository;

import org.jooq.DSLContext;
import org.springframework.stereotype.Repository;

/** Stores only the list version, never events or delivery state. */
@Repository
public class StudentRevisionRepository {
    private final DSLContext db;
    public StudentRevisionRepository(DSLContext db) { this.db = db; }

    public long lock() {
        return db.fetchOne("select revision from student_revision where id = 1 for update").get(0, Long.class);
    }
    public long current() {
        return db.fetchOne("select revision from student_revision where id = 1").get(0, Long.class);
    }
    public long increment() {
        return db.fetchOne("update student_revision set revision = revision + 1 where id = 1 returning revision").get(0, Long.class);
    }
}
