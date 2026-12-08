import '../core/api_client.dart';
import '../core/offline_store.dart';
import 'mobile_home_data.dart';

class Bill {
  const Bill({
    required this.id,
    required this.periodStart,
    required this.periodEnd,
    required this.usageLiters,
    required this.amountEtb,
    required this.status,
    required this.dueDate,
    this.rate = 5.0,
    this.isEstimated = false,
  });

  final String id;
  final String periodStart;
  final String periodEnd;
  final double usageLiters;
  final double amountEtb;
  final String status;
  final String dueDate;
  final double rate;
  final bool isEstimated;

  factory Bill.fromJson(Map<String, dynamic> j) => Bill(
        id: j['id'] as String,
        periodStart: j['periodStart'] as String? ?? '2025-05-01',
        periodEnd: j['periodEnd'] as String? ?? '2025-05-30',
        usageLiters: (j['usageLiters'] as num?)?.toDouble() ?? 0.0,
        amountEtb: (j['amountEtb'] as num?)?.toDouble() ?? 0.0,
        status: j['status'] as String? ?? 'pending',
        dueDate: j['dueDate'] as String? ?? '',
        rate: (j['rate'] as num?)?.toDouble() ?? 5.0,
        isEstimated: j['isEstimated'] == true,
      );
}

class DailyUsage {
  const DailyUsage({required this.day, required this.usageLiters});
  final String day;
  final double usageLiters;

  factory DailyUsage.fromJson(Map<String, dynamic> j) => DailyUsage(
        day: j['day'] as String,
        usageLiters: double.tryParse(j['usageLiters']?.toString() ?? '0') ?? 0,
      );
}

class SupportTicket {
  const SupportTicket({
    required this.id,
    required this.issue,
    required this.priority,
    required this.status,
    required this.createdAt,
    this.type = 'Sensor Issue',
    this.description = '',
    this.deviceId,
    this.technicianId,
    this.technicianName,
    this.customerAddress = '',
    this.notes = '',
    this.progressNotes = '',
    this.rejectionReason = '',
    this.assignedAt,
    this.acceptedAt,
    this.resolvedAt,
    this.updatedAt,
  });

  final String id;
  final String issue;
  final String priority;
  final String status;
  final String createdAt;
  final String type;
  final String description;
  final String? deviceId;
  final String? technicianId;
  final String? technicianName;
  final String customerAddress;
  final String notes;
  final String progressNotes;
  final String rejectionReason;
  final String? assignedAt;
  final String? acceptedAt;
  final String? resolvedAt;
  final String? updatedAt;

  factory SupportTicket.fromJson(Map<String, dynamic> j) {
    return SupportTicket(
      id: j['id'] as String,
      issue: j['issue'] as String? ?? 'Sensor Issue',
      priority: j['priority'] as String? ?? 'Medium',
      status: j['status'] as String? ?? 'open',
      createdAt: j['createdAt'] as String? ?? DateTime.now().toIso8601String(),
      type: j['type'] as String? ?? 'Sensor Issue',
      description: j['description'] as String? ?? (j['issue'] as String? ?? ''),
      deviceId: j['deviceId']?.toString() ?? j['meterId']?.toString(),
      technicianId: j['technicianId'] as String?,
      technicianName: j['technicianName'] as String?,
      customerAddress: j['customerAddress'] as String? ?? '',
      notes: j['notes'] as String? ?? '',
      progressNotes: j['progressNotes'] as String? ?? '',
      rejectionReason: j['rejectionReason'] as String? ?? '',
      assignedAt: j['assignedAt'] as String?,
      acceptedAt: j['acceptedAt'] as String?,
      resolvedAt: j['resolvedAt'] as String?,
      updatedAt: j['updatedAt'] as String?,
    );
  }
}

class AppNotification {
  const AppNotification({
    required this.id,
    required this.type,
    required this.title,
    required this.message,
    required this.createdAt,
    this.read = false,
    this.relatedId,
  });

  final String id;
  final String type;
  final String title;
  final String message;
  final String createdAt;
  final bool read;
  final String? relatedId;

  factory AppNotification.fromJson(Map<String, dynamic> json) => AppNotification(
        id: json['id']?.toString() ?? '',
        type: json['type']?.toString() ?? 'info',
        title: json['title']?.toString() ?? 'Notification',
        message: json['message']?.toString() ?? '',
        createdAt: json['createdAt']?.toString() ?? '',
        read: json['read'] as bool? ?? false,
        relatedId: json['relatedId']?.toString(),
      );
}

class MobileRepository {
  MobileRepository(this._client);
  final ApiClient _client;

  DateTime? lastSyncedAt;
  bool showingCachedData = false;
  int pendingMutations = 0;

  Future<T> _cached<T>(
    String key,
    Future<dynamic> Function() load,
    T Function(dynamic payload) parse,
  ) async {
    try {
      final payload = await load();
      final store = await OfflineStore.instance();
      await store.save(key, payload);
      lastSyncedAt = DateTime.now();
      showingCachedData = false;
      return parse(payload);
    } catch (error) {
      if (!isOfflineError(error)) rethrow;
      final cached = await (await OfflineStore.instance()).read(key);
      if (cached == null) rethrow;
      lastSyncedAt = cached.savedAt;
      showingCachedData = true;
      return parse(cached.payload);
    }
  }

  Future<int> flushQueue() async {
    final queue = await MutationQueue.instance();
    final pending = await queue.all();
    final remaining = <QueuedMutation>[];
    for (final item in pending) {
      try {
        if (item.method == 'PATCH') {
          await _client.patch(item.path, item.body, idempotencyKey: item.id);
        } else {
          await _client.post(item.path, item.body, idempotencyKey: item.id);
        }
      } catch (error) {
        if (isOfflineError(error)) {
          remaining.add(item.copyWith(attempts: item.attempts + 1));
          remaining.addAll(pending.skip(pending.indexOf(item) + 1));
          break;
        }
        // Drop poison messages after repeated non-network failures.
        if (item.attempts < 3) {
          remaining.add(item.copyWith(attempts: item.attempts + 1));
        }
      }
    }
    await queue.replace(remaining);
    pendingMutations = remaining.length;
    return remaining.length;
  }

  Future<MobileHomeData> fetchHome() async {
    await flushQueue();
    return _cached(
      'mobile-home',
      () => _client.get('/api/mobile/home'),
      (payload) => MobileHomeData.fromJson(Map<String, dynamic>.from(payload as Map)),
    );
  }

  Future<Map<String, dynamic>> toggleValve([String? nextState]) async {
    final body = nextState != null ? {'valveState': nextState} : <String, dynamic>{};
    final res = await _client.post('/api/mobile/valve', body);
    return Map<String, dynamic>.from(res as Map);
  }

  Future<List<DailyUsage>> fetchDailyUsage() async {
    return _cached(
      'daily-usage',
      () => _client.get('/api/mobile/readings/daily'),
      (payload) => (payload as List<dynamic>)
          .map((e) => DailyUsage.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList(),
    );
  }

  Future<void> requestPayment({
    required String billId,
    required double amount,
    required String reference,
  }) async {
    await _client.post('/api/mobile/payments', {
      'billId': billId,
      'amount': amount,
      'method': 'chappa',
      'reference': reference,
      'status': 'pending',
    });
  }

  Future<List<Bill>> fetchBills() async {
    return _cached(
      'bills',
      () => _client.get('/api/mobile/bills'),
      (payload) => (payload as List<dynamic>)
          .map((e) => Bill.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList(),
    );
  }

  Future<List<SupportTicket>> fetchTickets() async {
    return _cached(
      'tickets',
      () => _client.get('/api/mobile/support-tickets'),
      (payload) => (payload as List<dynamic>)
          .map((e) => SupportTicket.fromJson(Map<String, dynamic>.from(e as Map)))
          .toList(),
    );
  }

  Future<SupportTicket> createTicket(
    String issue,
    String priority, {
    String type = 'Sensor Issue',
    String description = '',
    String? customerAddress,
    String? idempotencyKey,
  }) async {
    final key = idempotencyKey ?? newIdempotencyKey();
    final body = <String, dynamic>{
      'issue': issue,
      'priority': priority,
      'type': type,
      'description': description.isNotEmpty ? description : issue,
      if (customerAddress != null && customerAddress.trim().isNotEmpty)
        'customerAddress': customerAddress.trim(),
    };
    try {
      final json = await _client.post(
        '/api/mobile/support-tickets',
        body,
        idempotencyKey: key,
      );
      return SupportTicket.fromJson(Map<String, dynamic>.from(json as Map));
    } catch (error) {
      if (!isOfflineError(error)) rethrow;
      await (await MutationQueue.instance()).enqueue(QueuedMutation(
        id: key,
        method: 'POST',
        path: '/api/mobile/support-tickets',
        body: body,
      ));
      pendingMutations += 1;
      throw Exception('Saved offline. The ticket will be sent when you are back online.');
    }
  }

  Future<SupportTicket> decideInstallation(
    String ticketId, {
    required bool approve,
    String? notes,
  }) async {
    final json = await _client.patch(
      '/api/mobile/support-tickets/$ticketId/decision',
      {
        'decision': approve ? 'approve' : 'reject',
        if (notes != null && notes.trim().isNotEmpty) 'notes': notes.trim(),
      },
    );
    return SupportTicket.fromJson(Map<String, dynamic>.from(json as Map));
  }

}

extension MobileRepositorySrsFeatures on MobileRepository {
  Future<SupportTicket> fetchTicket(String id) async {
    final json = await _client.get('/api/mobile/support-tickets/$id');
    return SupportTicket.fromJson(Map<String, dynamic>.from(json as Map));
  }

  Future<({List<AppNotification> items, int unread})>
      fetchNotificationResult() async {
    final json = Map<String, dynamic>.from(await _cached(
      'notifications',
      () => _client.get('/api/notifications'),
      (payload) => payload,
    ) as Map);
    final rawItems = (json['items'] as List<dynamic>? ?? []);
    final items = rawItems
        .map((item) =>
            AppNotification.fromJson(Map<String, dynamic>.from(item as Map)))
        .toList();
    final unread = (json['unread'] as num?)?.toInt() ??
        items.where((item) => !item.read).length;
    return (items: items, unread: unread);
  }

  Future<List<AppNotification>> fetchNotifications() async {
    final res = await fetchNotificationResult();
    return res.items;
  }

  Future<void> markNotificationRead(String id) async {
    await _client.patch('/api/notifications/$id/read', {});
  }

  Future<void> markAllNotificationsRead() async {
    await _client.patch('/api/notifications/read-all', {});
  }

  Future<List<PaymentRecord>> fetchPayments() async {
    final list = await _client.get('/api/mobile/payments') as List<dynamic>;
    return list.map((item) => PaymentRecord.fromJson(Map<String, dynamic>.from(item as Map))).toList();
  }

  Future<Map<String, dynamic>> payWithChapa(Bill bill) async {
    final response = await _client.post('/api/mobile/payments/chapa', {
      'billId': bill.id,
      'amount': bill.amountEtb,
    });
    return Map<String, dynamic>.from(response as Map);
  }
}

class PaymentRecord {
  const PaymentRecord({
    required this.amount,
    required this.status,
    required this.reference,
    required this.createdAt,
    this.billId = '',
    this.method = 'chapa',
  });
  final double amount;
  final String status;
  final String reference;
  final String createdAt;
  final String billId;
  final String method;

  factory PaymentRecord.fromJson(Map<String, dynamic> json) => PaymentRecord(
        amount: (json['amount'] as num?)?.toDouble() ?? 0,
        status: json['status']?.toString() ?? 'pending',
        reference: json['reference']?.toString() ?? '-',
        createdAt: json['createdAt']?.toString() ?? '',
        billId: json['billId']?.toString() ?? '',
        method: json['method']?.toString() ?? 'chapa',
      );
}
