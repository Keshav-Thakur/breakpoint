# Kafka teaching labs

The four standalone exercises live at `/labs/kafka/${id}`. Import the browser-independent `kafkaLabs` array from `lib/domain-labs/kafka/catalog.ts` to add them to a catalog; each item contains `id`, `title`, `description`, and `topics`. Build links with `/labs/kafka/${item.id}`. No shared catalog is modified by this slice.

Controls and results exist only in the current page's React state. Refreshing or leaving the page can discard them. These exercises do not use browser persistence or the existing cloud sync.

The deterministic calculations are educational approximations, not a Kafka cluster, operational guarantee, or exact prediction. Each lab displays its model assumptions and failure scenario in the interface.
