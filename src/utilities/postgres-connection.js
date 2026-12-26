export function postgresConnectionOptions(connectionString, rejectUnauthorized) {
  const url = new URL(connectionString);
  url.searchParams.delete("sslmode");

  return {
    connectionString: url.toString(),
    ssl: { rejectUnauthorized },
  };
}