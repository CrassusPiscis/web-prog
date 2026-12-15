package com.example.webprog.service;

import com.example.webprog.repository.StudentRevisionRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class StudentRevisionService {
    private final StudentRevisionRepository repository;
    public StudentRevisionService(StudentRevisionRepository repository) { this.repository = repository; }

    @Transactional(propagation = Propagation.MANDATORY)
    public long lock() { return repository.lock(); }

    public long current() { return repository.current(); }

    @Transactional(propagation = Propagation.MANDATORY)
    public long advance() { return repository.increment(); }
}
