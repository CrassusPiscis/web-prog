package com.example.webprog.service;
import com.example.webprog.dto.StudentCreateRequest;
import com.example.webprog.repository.StudentRepository;
import org.jooq.DSLContext;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import jakarta.validation.Validator;
import java.util.*;
@Service
public class StudentImport {
 public record Batch(String requestId,long revision,String policy,List<StudentCreateRequest> rows){}
 private final DSLContext db;private final StudentEvents events;private final StudentRepository repo;private final Validator validator;
 public StudentImport(DSLContext db,StudentEvents events,StudentRepository repo,Validator validator){this.db=db;this.events=events;this.repo=repo;this.validator=validator;}
 @Transactional
 public Map<String,Object> apply(Batch b,String actor){
  if(b==null||b.requestId()==null||!b.requestId().matches("[a-fA-F0-9-]{36}")||b.rows()==null||b.rows().isEmpty()||b.rows().size()>20000||b.policy()==null||!Set.of("reject","skip","update").contains(b.policy())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Invalid import");
  events.lock();
  var receipt=db.fetchOne("SELECT * FROM student_import_receipts WHERE request_id=?",b.requestId());
  if(receipt!=null){if(!actor.equals(receipt.get("actor")))throw new ResponseStatusException(HttpStatus.FORBIDDEN);return Map.of("created",receipt.get("created_count"),"updated",receipt.get("updated_count"),"skipped",receipt.get("skipped_count"),"revision",receipt.get("revision"));}
  if(b.revision()!=events.revision())throw new ResponseStatusException(HttpStatus.CONFLICT,"Данные изменились после предпросмотра; повторите импорт");
  Set<Long> seen=new HashSet<>();int created=0,updated=0,skipped=0;
  for(var row:b.rows()){
   if(row==null||!validator.validate(row).isEmpty()||!seen.add(row.isuId()))throw new ResponseStatusException(HttpStatus.BAD_REQUEST,"Некорректная или повторная строка CSV");
   var found=db.fetchOne("SELECT id FROM students WHERE isu_id=?",row.isuId()); Long existing=found==null?null:found.get(0,Long.class);
   if(existing!=null){
    if(b.policy().equals("reject"))throw new ResponseStatusException(HttpStatus.CONFLICT,"ИСУ уже существует: "+row.isuId());
    if(b.policy().equals("skip")){skipped++;continue;}
    events.record("updated",repo.update(existing,row));updated++;
   }else{events.record("created",repo.create(row));created++;}
  }
  long revision=events.revision();
  db.execute("INSERT INTO student_import_receipts(request_id,actor,created_count,updated_count,skipped_count,revision) VALUES (?,?,?,?,?,?)",b.requestId(),actor,created,updated,skipped,revision);
  return Map.of("created",created,"updated",updated,"skipped",skipped,"revision",revision);
 }
}
