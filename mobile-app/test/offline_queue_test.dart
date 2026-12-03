import 'package:flutter_test/flutter_test.dart';
import 'package:smart_water_mobile/core/offline_store.dart';

void main() {
  test('cache round-trips a document and mutation queue keeps idempotency keys', () async {
    final store = MemoryKeyValueStore();
    final cache = OfflineStore(store);
    await cache.save('mobile-home', {'customerName': 'Amina', 'meterId': 'Not assigned'});
    final cached = await cache.read('mobile-home');
    expect(cached, isNotNull);
    expect((cached!.payload as Map)['customerName'], 'Amina');
    expect(cached.isStale, isFalse);

    final queue = MutationQueue(store);
    final first = QueuedMutation(
      id: '11111111-1111-4111-8111-111111111111',
      method: 'POST',
      path: '/api/mobile/support-tickets',
      body: {'type': 'Water Meter Request', 'issue': 'Need a meter'},
    );
    await queue.enqueue(first);
    await queue.enqueue(first);
    final items = await queue.all();
    expect(items, hasLength(1));
    expect(items.single.id, first.id);

    await queue.replace([items.single.copyWith(attempts: 2)]);
    expect((await queue.all()).single.attempts, 2);
  });

  test('offline errors are recognized separately from auth failures', () {
    expect(isOfflineError(Exception('SocketException: connection refused')), isTrue);
    expect(isOfflineError(Exception('Invalid or missing token')), isFalse);
  });
}
