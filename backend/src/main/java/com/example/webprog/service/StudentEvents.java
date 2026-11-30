package com.example.webprog.service;
import com.example.webprog.dto.StudentResponse;
import org.jooq.DSLContext;
import org.springframework.stereotype.Service;
import org.springframework.security.core.context.SecurityContextHolder;
@Service
public class StudentEvents {
 private final DSLContext db;
 public StudentEvents(DSLContext db){this.db=db;}
 public void lock(){ db.fetch("SELECT revision FROM student_revision WHERE id=1 FOR UPDATE"); }
 public long revision(){return db.fetchOne("SELECT revision FROM student_revision WHERE id=1").get(0,Long.class);}
 public void record(String action,StudentResponse s){
  long id=db.fetchOne("UPDATE student_revision SET revision=revision+1 WHERE id=1 RETURNING revision").get(0,Long.class);
  var auth=SecurityContextHolder.getContext().getAuthentication();
  db.execute("INSERT INTO student_outbox(id,action,student_id,student_name,actor) VALUES (?,?,?,?,?)",id,action,s.id(),s.fullName(),auth==null?"system":auth.getName());
 }
}
