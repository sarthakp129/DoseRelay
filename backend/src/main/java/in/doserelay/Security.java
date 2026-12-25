package in.doserelay;

import java.util.*;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.*;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;

@Configuration
@Profile("!worker & !migrate")
@RestController
class Security {
  private final JdbcTemplate db;

  Security(JdbcTemplate db) {
    this.db = db;
  }

  @org.springframework.scheduling.annotation.Scheduled(fixedDelay = 600000, initialDelay = 600000)
  void cleanLimits() {
    db.update("DELETE FROM login_limits WHERE started_at<now()-interval '10 minutes'");
  }

  private HttpSecurity secure(HttpSecurity http) throws Exception {
    return http.headers(
        h ->
            h.contentSecurityPolicy(
                    c ->
                        c.policyDirectives(
                            "default-src 'self'; frame-ancestors 'none'; object-src 'none'"))
                .contentTypeOptions(org.springframework.security.config.Customizer.withDefaults())
                .httpStrictTransportSecurity(
                    t -> t.maxAgeInSeconds(31536000).includeSubDomains(false)));
  }

  @Bean
  BCryptPasswordEncoder encoder() {
    return new BCryptPasswordEncoder(12);
  }

  @Bean
  UserDetailsService users(JdbcTemplate db) {
    return login ->
        db
            .query(
                "SELECT * FROM accounts WHERE login=?",
                (rs, i) ->
                    User.withUsername(rs.getString("login"))
                        .password(rs.getString("password_hash"))
                        .roles(rs.getString("role"))
                        .build(),
                login)
            .stream()
            .findFirst()
            .orElseThrow(() -> new UsernameNotFoundException("Invalid login"));
  }

  @GetMapping("/api/v1/csrf")
  Map<String, String> csrf(CsrfToken token) {
    return Map.of("token", token.getToken());
  }

  @Bean
  @org.springframework.core.annotation.Order(1)
  SecurityFilterChain metrics(HttpSecurity http) throws Exception {
    return secure(http)
        .securityMatcher("/api/v1/ops/prometheus")
        .authorizeHttpRequests(a -> a.anyRequest().hasRole("OPERATOR"))
        .httpBasic(
            b ->
                b.authenticationEntryPoint(
                    (req, res, err) -> {
                      res.setHeader("WWW-Authenticate", "Basic realm=\"metrics\"");
                      Errors.write(res, 401);
                    }))
        .exceptionHandling(e -> e.accessDeniedHandler((req, res, err) -> Errors.write(res, 403)))
        .requestCache(c -> c.disable())
        .build();
  }

  @Bean
  SecurityFilterChain chain(HttpSecurity http) throws Exception {
    return secure(http)
        .addFilterBefore(
            new LoginLimit(db),
            org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter
                .class)
        .authorizeHttpRequests(
            auth ->
                auth.requestMatchers("/api/v1/ops/health/**", "/api/v1/csrf", "/error")
                    .permitAll()
                    .requestMatchers(
                        "/v3/api-docs", "/api/v1/ops/summary", "/api/v1/ops/outbox/*/requeue")
                    .hasRole("OPERATOR")
                    .requestMatchers("/api/v1/me")
                    .authenticated()
                    .requestMatchers("/api/v1/me/**", "/api/v1/entries/**")
                    .hasRole("RESIDENT")
                    .requestMatchers("/api/v1/check-ins", "/api/v1/drives/*/summary")
                    .hasRole("STAFF")
                    .requestMatchers(
                        org.springframework.http.HttpMethod.GET,
                        "/api/v1/clinics/**",
                        "/api/v1/drives/**")
                    .hasAnyRole("RESIDENT", "STAFF")
                    .requestMatchers("/api/v1/drives/**")
                    .hasRole("STAFF")
                    .requestMatchers("/", "/assets/**", "/index.html")
                    .permitAll()
                    .requestMatchers(
                        org.springframework.boot.security.autoconfigure.actuate.web.servlet
                            .EndpointRequest.toAnyEndpoint())
                    .denyAll()
                    .requestMatchers("/api/v1/ops/**")
                    .denyAll()
                    .anyRequest()
                    .denyAll())
        .requestCache(c -> c.disable())
        .formLogin(
            f ->
                f.loginProcessingUrl("/api/v1/session")
                    .successHandler((req, res, a) -> res.setStatus(204))
                    .failureHandler((req, res, e) -> Errors.write(res, 401))
                    .permitAll())
        .logout(
            l ->
                l.logoutRequestMatcher(
                        req ->
                            "DELETE".equals(req.getMethod())
                                && "/api/v1/session".equals(req.getServletPath()))
                    .logoutSuccessHandler((req, res, a) -> res.setStatus(204)))
        .exceptionHandling(
            e ->
                e.accessDeniedHandler((req, res, err) -> Errors.write(res, 403))
                    .authenticationEntryPoint(
                        (req, res, ex) ->
                            Errors.write(
                                res,
                                req.getRequestURI().startsWith("/api/v1/ops/")
                                        && !req.getRequestURI().equals("/api/v1/ops/summary")
                                        && !req.getRequestURI().startsWith("/api/v1/ops/outbox/")
                                    ? 404
                                    : 401)))
        .build();
  }
}
