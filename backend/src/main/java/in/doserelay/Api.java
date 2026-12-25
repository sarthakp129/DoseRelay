package in.doserelay;

import static org.springframework.http.HttpStatus.*;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.security.Principal;
import java.time.*;
import java.util.*;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;

@RestController
@Profile("!worker & !migrate")
@RequestMapping("/api/v1")
record Api(Accounts accounts, Directory directory, Allocation allocation) {
  record Draft(
      @Min(1) @Max(10000) int capacity,
      @NotNull OffsetDateTime opens,
      @NotNull OffsetDateTime cutoff,
      @NotNull OffsetDateTime start) {}

  record Booking(@NotNull UUID driveId) {}

  record CheckIn(@NotNull UUID entryId) {}

  @GetMapping("/me")
  Account me(Principal user) {
    return accounts.current(user);
  }

  private org.springframework.http.ResponseEntity<List<Map<String, Object>>> page(
      List<Map<String, Object>> rows, int size) {
    var response = org.springframework.http.ResponseEntity.ok();
    if (rows.size() > size) {
      rows.removeLast();
      response.header("X-Next-Cursor", rows.getLast().get("id").toString());
    }
    return response.body(rows);
  }

  @GetMapping("/clinics")
  org.springframework.http.ResponseEntity<List<Map<String, Object>>> clinics(
      @RequestParam(defaultValue = "") String q,
      @RequestParam(required = false) UUID cursor,
      @RequestParam(defaultValue = "100") @Min(1) @Max(100) int size) {
    return page(directory.clinics(q, cursor, size), size);
  }

  @GetMapping("/drives")
  org.springframework.http.ResponseEntity<List<Map<String, Object>>> drives(
      Principal p,
      @RequestParam(defaultValue = "") String q,
      @RequestParam(required = false) LocalDate date,
      @RequestParam(required = false) UUID cursor,
      @RequestParam(defaultValue = "100") @Min(1) @Max(100) int size) {
    return page(directory.drives(me(p), q, date, cursor, size), size);
  }

  @PostMapping("/drives")
  @ResponseStatus(CREATED)
  Map<String, UUID> create(Principal p, @Valid @RequestBody Draft draft) {
    return Map.of("id", directory.create(me(p), draft));
  }

  @PostMapping("/drives/{id}/publish")
  @ResponseStatus(NO_CONTENT)
  void publish(Principal p, @PathVariable UUID id) {
    directory.publish(me(p), id);
  }

  @PostMapping("/entries")
  @ResponseStatus(CREATED)
  Allocation.Result book(
      Principal p, @Valid @RequestBody Booking body, @RequestHeader("Idempotency-Key") UUID key) {
    return allocation.book(me(p).id(), body.driveId(), key);
  }

  @PostMapping("/entries/{id}/{action:accept|decline|cancel}")
  Allocation.Result change(Principal p, @PathVariable UUID id, @PathVariable String action) {
    return allocation.change(me(p), id, action);
  }

  @PostMapping("/check-ins")
  Allocation.Result check(Principal p, @Valid @RequestBody CheckIn body) {
    return allocation.change(me(p), body.entryId(), "check-in");
  }

  @GetMapping("/me/entries")
  List<Map<String, Object>> entries(Principal p) {
    return directory.entries(me(p));
  }

  @GetMapping("/drives/{id}/summary")
  Directory.Summary summary(
      Principal p,
      @PathVariable UUID id,
      @RequestParam(defaultValue = "9223372036854775807") @Positive long cursor,
      @RequestParam(defaultValue = "100") @Min(1) @Max(500) int size,
      @RequestParam(defaultValue = "") @Pattern(regexp = "[a-fA-F0-9-]{0,36}") String ref) {
    return directory.summary(me(p), id, cursor, size, ref);
  }

  @GetMapping("/me/inbox")
  org.springframework.http.ResponseEntity<List<Map<String, Object>>> inbox(
      Principal p,
      @RequestParam(required = false) UUID cursor,
      @RequestParam(defaultValue = "100") @Min(1) @Max(100) int size) {
    return page(directory.inbox(me(p), cursor, size), size);
  }

  @PostMapping("/ops/outbox/{id}/requeue")
  @ResponseStatus(NO_CONTENT)
  void requeue(Principal principal, @PathVariable UUID id) {
    directory.requeue(me(principal), id);
  }

  @GetMapping("/ops/summary")
  Map<String, Object> metrics() {
    return directory.metrics();
  }
}

@RestControllerAdvice
class Errors {
  @ExceptionHandler(org.springframework.dao.DuplicateKeyException.class)
  @ResponseStatus(CONFLICT)
  Map<String, String> duplicate() {
    return Map.of("code", "DUPLICATE");
  }

  @ExceptionHandler({
    org.springframework.dao.TransientDataAccessException.class,
    org.springframework.transaction.CannotCreateTransactionException.class,
    org.springframework.jdbc.CannotGetJdbcConnectionException.class
  })
  @ResponseStatus(SERVICE_UNAVAILABLE)
  Map<String, String> unavailable() {
    return Map.of("code", "RETRY_LATER");
  }
}
