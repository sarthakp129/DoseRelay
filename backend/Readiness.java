import java.net.HttpURLConnection;
import java.net.URI;

/** Compose probe for the minimal Java image, which has no shell or curl. */
public final class Readiness {
  public static void main(String[] args) throws Exception {
    var uri = URI.create("http://127.0.0.1:8090/api/v1/ops/health/readiness");
    var connection = (HttpURLConnection) uri.toURL().openConnection();
    connection.setConnectTimeout(1000);
    connection.setReadTimeout(3000);
    connection.setInstanceFollowRedirects(false);
    if (connection.getResponseCode() != 200) System.exit(1);
  }
}
