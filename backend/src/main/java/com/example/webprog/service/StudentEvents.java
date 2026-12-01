package com.example.webprog.service;

import com.example.webprog.dto.StudentResponse;
import org.jooq.DSLContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import java.util.List;

/** Transactional outbox. The revision row serializes writes and commit order. */
@Component
public class StudentEvents {
    private final DSLContext db;
    public StudentEvents(DSLContext db) { this.db = db; }

    public long lock() {
        return db.fetchOne("select revision from student_revision where id = 1 for update").get(0, Long.class);
    }
    public long revision() {
        return db.fetchOne("select revision from student_revision where id = 1").get(0, Long.class);
    }
    public void record(String action, StudentResponse student) {
        long id = db.fetchOne("update student_revision set revision = revision + 1 where id = 1 returning revision").get(0, Long.class);
        var auth = SecurityContextHolder.getContext().getAuthentication();
        String actor = auth == null ? "system" : auth.getName();
        db.execute("insert into student_outbox(id, action, student_id, student_name, actor) values (?, ?, ?, ?, ?)",
                id, action, student.id(), student.fullName(), actor);
    }
    public List<Event> after(long after) {
        return db.fetch("select id, action, student_id, student_name, actor, created_at from student_outbox where id > ? order by id limit 100", after)
                .map(r -> new Event(r.get("id", Long.class), r.get("action", String.class),
                        r.get("student_id", Long.class), r.get("student_name", String.class),
                        r.get("actor", String.class), r.get("created_at", String.class)));
    }
    public record Event(long id, String action, long studentId, String studentName, String actor, String createdAt) {}
}
