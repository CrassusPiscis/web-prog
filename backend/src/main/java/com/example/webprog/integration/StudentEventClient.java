package com.example.webprog.integration;

import com.example.webprog.dto.StudentChangedEvent;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

/** HTTP adapter. Only this class knows Node's endpoint and service credential. */
@Component
public class StudentEventClient {
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
    private final URI endpoint;
    private final String secret;
    private final ObjectMapper json;

    public StudentEventClient(@Value("${REALTIME_URL:http://localhost:3001}") String url,
                              @Value("${REALTIME_SERVICE_TOKEN}") String secret, ObjectMapper json) {
        if (secret.isBlank()) throw new IllegalArgumentException("REALTIME_SERVICE_TOKEN is required");
        this.endpoint = URI.create(url.replaceAll("/+$", "") + "/internal/student-events");
        this.secret = secret;
        this.json = json;
    }

    public void send(StudentChangedEvent event) throws IOException, InterruptedException {
        var request = HttpRequest.newBuilder(endpoint).timeout(Duration.ofSeconds(5))
                .header("Content-Type", "application/json")
                .header("X-Service-Token", secret)
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(event))).build();
        var response = http.send(request, HttpResponse.BodyHandlers.discarding());
        if (response.statusCode() < 200 || response.statusCode() >= 300)
            throw new IOException("Node returned HTTP " + response.statusCode());
    }
}
