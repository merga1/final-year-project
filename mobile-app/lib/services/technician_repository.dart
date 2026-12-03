import '../core/api_client.dart';
import '../core/offline_store.dart';
import '../models/technician_models.dart';

class TechnicianRepository {
  TechnicianRepository(this._client);

  final ApiClient _client;

  Future<TechnicianSummary> fetchSummary() async =>
      TechnicianSummary.fromJson(Map<String, dynamic>.from(
          await _client.get('/api/technician/home') as Map));

  Future<List<TechnicianTicket>> fetchTickets({String? status}) async {
    final suffix = status == null || status == 'All'
        ? ''
        : '?status=${Uri.encodeQueryComponent(status.toLowerCase().replaceAll(' ', '_'))}';
    final json = await _client.get('/api/technician/tickets$suffix')
        as List<dynamic>;
    return json
        .map((item) => TechnicianTicket.fromJson(
            Map<String, dynamic>.from(item as Map)))
        .toList();
  }

  Future<TechnicianTicket> updateTicket(
      String id, Map<String, dynamic> body) async {
    final key = body['idempotencyKey']?.toString() ?? newIdempotencyKey();
    final payload = Map<String, dynamic>.from(body)..remove('idempotencyKey');
    try {
      final json = await _client.patch(
        '/api/technician/tickets/$id',
        payload,
        idempotencyKey: key,
      );
      return TechnicianTicket.fromJson(Map<String, dynamic>.from(json as Map));
    } catch (error) {
      if (!isOfflineError(error)) rethrow;
      await (await MutationQueue.instance()).enqueue(QueuedMutation(
        id: key,
        method: 'PATCH',
        path: '/api/technician/tickets/$id',
        body: payload,
      ));
      throw Exception(
          'Saved offline. The ticket update will sync when you are back online.');
    }
  }

  Future<TechnicianDeviceSnapshot> fetchDevice(String ticketId) async =>
      TechnicianDeviceSnapshot.fromJson(Map<String, dynamic>.from(
          await _client.get('/api/technician/tickets/$ticketId/device') as Map));

  Future<({List<TechnicianNotification> items, int unread})>
      fetchNotificationResult() async {
    final json = Map<String, dynamic>.from(
        await _client.get('/api/notifications') as Map);
    final rawItems = json['items'] as List<dynamic>? ?? [];
    final items = rawItems
        .map((item) => TechnicianNotification.fromJson(
            Map<String, dynamic>.from(item as Map)))
        .toList();
    final unread = (json['unread'] as num?)?.toInt() ??
        items.where((item) => !item.read).length;
    return (items: items, unread: unread);
  }

  Future<List<TechnicianNotification>> fetchNotifications() async {
    final res = await fetchNotificationResult();
    return res.items;
  }

  Future<void> markNotificationRead(String id) async {
    await _client.patch('/api/notifications/$id/read', {});
  }

  Future<void> markAllNotificationsRead() async {
    await _client.patch('/api/notifications/read-all', {});
  }

  /// Saves the GPS coordinates of the water meter linked to [ticketId].
  Future<void> updateMeterLocation(
      String ticketId, double latitude, double longitude) async {
    final key = newIdempotencyKey();
    final body = {'latitude': latitude, 'longitude': longitude};
    try {
      await _client.patch(
        '/api/technician/tickets/$ticketId/meter-location',
        body,
        idempotencyKey: key,
      );
    } catch (error) {
      if (!isOfflineError(error)) rethrow;
      await (await MutationQueue.instance()).enqueue(QueuedMutation(
        id: key,
        method: 'PATCH',
        path: '/api/technician/tickets/$ticketId/meter-location',
        body: body,
      ));
      throw Exception('Location saved offline and will sync when you reconnect.');
    }
  }

  /// Activates the ticket's water meter for usage after physical installation.
  Future<void> activateMeter(String ticketId) async {
    await _client.patch('/api/technician/tickets/$ticketId/activate-meter', {});
  }
}
