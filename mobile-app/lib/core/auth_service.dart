import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'api_client.dart';

class AuthService {
  static const _tokenKey = 'sw_token';
  static const _nameKey = 'sw_name';
  static const _emailKey = 'sw_email';
  static const _meterIdKey = 'sw_meterId';
  static const _roleKey = 'sw_role';
  static const _userIdKey = 'sw_userId';
  static const _mustChangePwKey = 'sw_mustChangePw';

  final ApiClient _client;
  final FlutterSecureStorage _secureStorage;

  AuthService(this._client, {FlutterSecureStorage? secureStorage})
      : _secureStorage = secureStorage ?? const FlutterSecureStorage();

  Future<bool> login(
    String email,
    String password, {
    bool rememberMe = true,
    String? role,
  }) async {
    if (email.trim().isEmpty || !email.contains('@')) {
      throw Exception('Enter a valid email address');
    }
    if (password.isEmpty) throw Exception('Enter your password');

    final data = await _client.post('/auth/login', <String, dynamic>{
      'email': email.trim(),
      'password': password,
      if (role != null) 'role': role,
    });
    final token = data is Map ? data['accessToken'] as String? : null;
    if (token == null || token.trim().isEmpty || data['user'] is! Map) {
      throw Exception('Login succeeded but no session token was returned. Update the backend and try again.');
    }
    final user = Map<String, dynamic>.from(data['user'] as Map);
    final sessionToken = token.trim();
    _client.token = sessionToken;
    final prefs = await SharedPreferences.getInstance();
    await _secureStorage.write(key: _tokenKey, value: rememberMe ? sessionToken : null);
    await prefs.setString(_nameKey, user['name'] as String? ?? '');
    await prefs.setString(_emailKey, user['email'] as String? ?? '');
    await prefs.setString(_meterIdKey, user['meterId']?.toString() ?? '');
    await prefs.setString(_roleKey, user['role'] as String? ?? 'customer');
    await prefs.setString(_userIdKey, user['sub']?.toString() ?? '');
    await prefs.setBool(_mustChangePwKey, user['mustChangePassword'] == true);
    if (rememberMe) {
      await prefs.setString(_tokenKey, sessionToken);
    } else {
      await prefs.remove(_tokenKey);
    }
    return true;
  }

  Future<bool> register({
    required String firstName,
    required String lastName,
    required String email,
    required String password,
    String? dateOfBirth,
    String? address,
    String? meterId,
  }) async {
    if (firstName.trim().isEmpty || lastName.trim().isEmpty) {
      throw Exception('Enter your first and last name');
    }
    if (password.length < 6) throw Exception('Password must be at least 6 characters');
    final data = await _client.post('/auth/register', {
      'name': '${firstName.trim()} ${lastName.trim()}',
      'firstName': firstName.trim(),
      'lastName': lastName.trim(),
      'email': email.trim(),
      'password': password,
      'dateOfBirth': dateOfBirth,
      'address': address,
      'meterId': meterId,
    });
    if (await _persistSessionFromAuthResponse(data)) return true;

    // Older backends create the account but do not return a JWT. Try login.
    try {
      await login(email.trim(), password);
      return true;
    } catch (_) {
      throw Exception(
        'Account created, but the server did not start a session. '
        'Update/redeploy the backend, then sign in with your email and password.',
      );
    }
  }

  Future<void> forgotPassword(String email) async {
    await _client.post('/auth/forgot-password', {'email': email.trim()});
  }

  Future<void> resetPassword({
    required String token,
    required String newPassword,
  }) async {
    await _client.post('/auth/reset-password', {
      'token': token.trim(),
      'newPassword': newPassword,
    });
  }

  /// Creates an active customer account, queues a water-meter request, and
  /// stores the session so the user can open support/profile immediately.
  Future<bool> registerMeterRequest({
    required String firstName,
    required String lastName,
    required String email,
    required String password,
    required String address,
    required String phone,
    String? details,
  }) async {
    final data = await _client.post('/auth/register-meter-request', {
      'name': '${firstName.trim()} ${lastName.trim()}',
      'email': email.trim(),
      'password': password,
      'address': address.trim(),
      'phone': phone.trim(),
      if (details != null && details.trim().isNotEmpty) 'details': details.trim(),
    });
    if (await _persistSessionFromAuthResponse(data)) return true;
    try {
      await login(email.trim(), password);
      return true;
    } catch (_) {
      throw Exception(
        'Account created, but the server did not start a session. '
        'Update/redeploy the backend, then sign in with your email and password.',
      );
    }
  }

  Future<bool> _persistSessionFromAuthResponse(dynamic data) async {
    if (data is! Map) return false;
    final token = data['accessToken'] as String?;
    if (token == null || token.trim().isEmpty || data['user'] is! Map) {
      return false;
    }
    final user = Map<String, dynamic>.from(data['user'] as Map);
    _client.token = token.trim();
    final prefs = await SharedPreferences.getInstance();
    await _secureStorage.write(key: _tokenKey, value: token.trim());
    await prefs.setString(_tokenKey, token.trim());
    await prefs.setString(_nameKey, user['name'] as String? ?? '');
    await prefs.setString(_emailKey, user['email'] as String? ?? '');
    await prefs.setString(
        _meterIdKey, user['meterId']?.toString() ?? '');
    await prefs.setString(_roleKey, user['role'] as String? ?? 'customer');
    await prefs.setString(_userIdKey, user['sub']?.toString() ?? '');
    return true;
  }

  Future<void> changePassword(String oldPassword, String newPassword) async {
    await _client.post('/auth/change-password', {
      'oldPassword': oldPassword,
      'newPassword': newPassword,
    });
    // Clear the first-login flag locally after a successful password change.
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_mustChangePwKey, false);
  }

  Future<bool> tryRestoreSession() async {
    String? token;
    try {
      // The secure-storage plugin is not available on every platform (for
      // example in unit tests), so never let session restore block startup.
      token = await _secureStorage
          .read(key: _tokenKey)
          .timeout(const Duration(seconds: 2));
    } catch (_) {}
    final prefs = await SharedPreferences.getInstance();
    token ??= prefs.getString(_tokenKey);
    if (token == null || token.isEmpty) return false;
    _client.token = token;
    return true;
  }

  Future<Map<String, String>> getStoredUser() async {
    final prefs = await SharedPreferences.getInstance();
    return {
      'name': prefs.getString(_nameKey) ?? '',
      'email': prefs.getString(_emailKey) ?? '',
      'meterId': prefs.getString(_meterIdKey) ?? '',
      'role': prefs.getString(_roleKey) ?? 'customer',
      'userId': prefs.getString(_userIdKey) ?? '',
      'mustChangePassword': prefs.getBool(_mustChangePwKey) == true ? 'true' : 'false',
    };
  }

  Future<void> updateStoredMeterId(String meterId) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_meterIdKey, meterId);
  }

  Future<void> logout() async {
    _client.token = null;
    try {
      await _secureStorage.delete(key: _tokenKey);
    } catch (_) {}
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_tokenKey);
    await prefs.remove(_nameKey);
    await prefs.remove(_emailKey);
    await prefs.remove(_meterIdKey);
    await prefs.remove(_roleKey);
    await prefs.remove(_userIdKey);
    await prefs.remove(_mustChangePwKey);
  }

  bool get isLoggedIn =>
      _client.token != null && _client.token!.trim().isNotEmpty;
}
