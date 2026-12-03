import 'dart:convert';
import 'dart:math';

import 'package:shared_preferences/shared_preferences.dart';

/// Minimal key/value so tests can run without the plugin.
abstract class KeyValueStore {
  Future<String?> getString(String key);
  Future<void> setString(String key, String value);
  Future<void> remove(String key);
}

class SharedPrefsStore implements KeyValueStore {
  SharedPrefsStore(this._prefs);
  final SharedPreferences _prefs;

  @override
  Future<String?> getString(String key) async => _prefs.getString(key);

  @override
  Future<void> setString(String key, String value) => _prefs.setString(key, value);

  @override
  Future<void> remove(String key) => _prefs.remove(key);
}

class MemoryKeyValueStore implements KeyValueStore {
  final Map<String, String> _data = {};

  @override
  Future<String?> getString(String key) async => _data[key];

  @override
  Future<void> setString(String key, String value) async {
    _data[key] = value;
  }

  @override
  Future<void> remove(String key) async {
    _data.remove(key);
  }
}

class CachedDocument {
  CachedDocument({required this.savedAt, required this.payload});

  final DateTime savedAt;
  final dynamic payload;

  bool get isStale => DateTime.now().difference(savedAt) > const Duration(minutes: 5);
}

class OfflineStore {
  OfflineStore(this._store);

  final KeyValueStore _store;
  static const _prefix = 'sw_cache_';

  static OfflineStore? _instance;

  static Future<OfflineStore> instance() async {
    if (_instance != null) return _instance!;
    final prefs = await SharedPreferences.getInstance();
    _instance = OfflineStore(SharedPrefsStore(prefs));
    return _instance!;
  }

  Future<void> save(String key, Object? payload) async {
    await _store.setString(
      '$_prefix$key',
      jsonEncode({
        'savedAt': DateTime.now().toUtc().toIso8601String(),
        'payload': payload,
      }),
    );
  }

  Future<CachedDocument?> read(String key) async {
    final raw = await _store.getString('$_prefix$key');
    if (raw == null || raw.isEmpty) return null;
    final decoded = jsonDecode(raw);
    if (decoded is! Map) return null;
    final savedAt = DateTime.tryParse(decoded['savedAt']?.toString() ?? '');
    if (savedAt == null) return null;
    return CachedDocument(savedAt: savedAt.toLocal(), payload: decoded['payload']);
  }
}

class QueuedMutation {
  QueuedMutation({
    required this.id,
    required this.method,
    required this.path,
    required this.body,
    this.attempts = 0,
    DateTime? createdAt,
  }) : createdAt = createdAt ?? DateTime.now().toUtc();

  final String id;
  final String method;
  final String path;
  final Map<String, dynamic> body;
  final int attempts;
  final DateTime createdAt;

  QueuedMutation copyWith({int? attempts}) => QueuedMutation(
        id: id,
        method: method,
        path: path,
        body: body,
        attempts: attempts ?? this.attempts,
        createdAt: createdAt,
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'method': method,
        'path': path,
        'body': body,
        'attempts': attempts,
        'createdAt': createdAt.toIso8601String(),
      };

  factory QueuedMutation.fromJson(Map<String, dynamic> json) => QueuedMutation(
        id: json['id']?.toString() ?? newIdempotencyKey(),
        method: json['method']?.toString() ?? 'POST',
        path: json['path']?.toString() ?? '',
        body: Map<String, dynamic>.from(json['body'] as Map? ?? {}),
        attempts: (json['attempts'] as num?)?.toInt() ?? 0,
        createdAt: DateTime.tryParse(json['createdAt']?.toString() ?? '') ?? DateTime.now().toUtc(),
      );
}

class MutationQueue {
  MutationQueue(this._store);

  final KeyValueStore _store;
  static const _key = 'sw_outbox';

  static MutationQueue? _instance;

  static Future<MutationQueue> instance() async {
    if (_instance != null) return _instance!;
    final prefs = await SharedPreferences.getInstance();
    _instance = MutationQueue(SharedPrefsStore(prefs));
    return _instance!;
  }

  Future<List<QueuedMutation>> all() async {
    final raw = await _store.getString(_key);
    if (raw == null || raw.isEmpty) return [];
    final decoded = jsonDecode(raw);
    if (decoded is! List) return [];
    return decoded
        .whereType<Map>()
        .map((item) => QueuedMutation.fromJson(Map<String, dynamic>.from(item)))
        .toList();
  }

  Future<void> enqueue(QueuedMutation mutation) async {
    final items = await all();
    if (items.any((item) => item.id == mutation.id)) return;
    items.add(mutation);
    await _write(items);
  }

  Future<void> replace(List<QueuedMutation> items) => _write(items);

  Future<void> _write(List<QueuedMutation> items) async {
    await _store.setString(_key, jsonEncode(items.map((item) => item.toJson()).toList()));
  }
}

bool isOfflineError(Object error) {
  final text = error.toString().toLowerCase();
  return text.contains('socket') ||
      text.contains('connection') ||
      text.contains('timed out') ||
      text.contains('timeout') ||
      text.contains('failed host') ||
      text.contains('network');
}

String newIdempotencyKey() {
  final rand = Random();
  final bytes = List<int>.generate(16, (_) => rand.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  String hex(int value) => value.toRadixString(16).padLeft(2, '0');
  final raw = bytes.map(hex).join();
  return '${raw.substring(0, 8)}-${raw.substring(8, 12)}-${raw.substring(12, 16)}-${raw.substring(16, 20)}-${raw.substring(20)}';
}
