import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_water_mobile/core/api_client.dart';
import 'package:smart_water_mobile/core/auth_service.dart';
import 'package:smart_water_mobile/models/technician_models.dart';
import 'package:smart_water_mobile/screens/technician_dashboard.dart';
import 'package:smart_water_mobile/services/technician_repository.dart';

class FakeTechnicianRepository extends TechnicianRepository {
  FakeTechnicianRepository() : super(ApiClient());

  TechnicianTicket ticket = const TechnicianTicket(
    id: 'ticket-1',
    type: 'Water Meter Request',
    description: 'Install smart meter at Bole House 12',
    status: 'assigned',
    createdAt: '2026-12-01T10:00:00Z',
    customerName: 'Abebe Bikila',
    customerAddress: 'Bole Subcity',
    priority: 'High',
    issue: 'Water Meter Request',
  );

  double? savedLat;
  double? savedLng;
  int notificationsFetchCount = 0;
  List<TechnicianNotification> notifications = [
    const TechnicianNotification(
      id: 'notif-1',
      title: 'New ticket assigned',
      message: 'Water Meter Request assigned to you.',
      createdAt: '2026-12-01T10:00:00Z',
      read: false,
    ),
  ];

  @override
  Future<TechnicianSummary> fetchSummary() async => const TechnicianSummary(
        assigned: 1,
        accepted: 0,
        resolved: 2,
        total: 3,
        technicianName: 'John Smith',
        email: 'john.smith@tech.water',
        zone: 'Zone A',
        specialization: 'Smart Meter Calibration',
        currentJobCount: 1,
        completedRepairs: 2,
      );

  @override
  Future<List<TechnicianTicket>> fetchTickets({String? status}) async => [ticket];

  @override
  Future<TechnicianDeviceSnapshot> fetchDevice(String ticketId) async {
    return TechnicianDeviceSnapshot(
      meterId: 'ESP32-099',
      flowRate: 0,
      turbidity: 1.5,
      valveState: 'OPEN',
      connectivity: 'OFFLINE',
      zone: 'Zone A',
      latitude: savedLat,
      longitude: savedLng,
    );
  }

  @override
  Future<TechnicianTicket> updateTicket(
      String id, Map<String, dynamic> body) async {
    final nextStatus = body['status']?.toString() ?? ticket.status;
    ticket = TechnicianTicket(
      id: ticket.id,
      type: ticket.type,
      description: ticket.description,
      status: nextStatus,
      createdAt: ticket.createdAt,
      customerName: ticket.customerName,
      customerAddress: ticket.customerAddress,
      priority: ticket.priority,
      issue: ticket.issue,
      notes: body['notes']?.toString() ?? ticket.notes,
      progressNotes:
          body['progressNotes']?.toString() ?? ticket.progressNotes,
    );
    return ticket;
  }

  @override
  Future<void> updateMeterLocation(
      String ticketId, double latitude, double longitude) async {
    savedLat = latitude;
    savedLng = longitude;
  }

  @override
  Future<({List<TechnicianNotification> items, int unread})>
      fetchNotificationResult() async {
    notificationsFetchCount++;
    return (
      items: notifications,
      unread: notifications.where((n) => !n.read).length,
    );
  }

  @override
  Future<void> markNotificationRead(String id) async {
    notifications = [
      for (final n in notifications)
        if (n.id == id)
          TechnicianNotification(
            id: n.id,
            title: n.title,
            message: n.message,
            createdAt: n.createdAt,
            read: true,
          )
        else
          n,
    ];
  }
}

void main() {
  testWidgets(
      'blocks GPS location before accepting, supports Use Current Location after accepting, and does not ask again',
      (tester) async {
    final repo = FakeTechnicianRepository();

    await tester.pumpWidget(
      MaterialApp(
        home: TechnicianTicketDetail(
          repo: repo,
          ticket: repo.ticket,
          locationProvider: () async => (
            latitude: 9.019200,
            longitude: 38.752500,
            accuracyMeters: 8.0,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // Before accepting: Accept/Reject visible, Set meter location hidden.
    expect(find.text('Accept'), findsOneWidget);
    expect(find.text('Reject'), findsOneWidget);
    expect(find.text('Set meter location'), findsNothing);
    expect(find.text('METER LOCATION'), findsNothing);

    // Accept the ticket -> stays on detail page and reveals Meter Location card.
    await tester.scrollUntilVisible(
      find.text('Accept'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.text('Accept'));
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(
      find.text('METER LOCATION'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('METER LOCATION'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('Set meter location'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Set meter location'), findsOneWidget);

    await tester.scrollUntilVisible(
      find.text('Start work'),
      200,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('Start work'), findsOneWidget);

    // Open GPS dialog and use current location.
    await tester.scrollUntilVisible(
      find.text('Set meter location'),
      -200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.tap(find.text('Set meter location'));
    await tester.pumpAndSettle();

    expect(find.text('Use Current Location'), findsOneWidget);
    await tester.tap(find.text('Use Current Location'));
    await tester.pumpAndSettle();

    expect(find.text('Current location captured (±8 m)'), findsOneWidget);
    expect(find.text('9.019200'), findsOneWidget);
    expect(find.text('38.752500'), findsOneWidget);

    await tester.tap(find.text('Save Location'));
    await tester.pumpAndSettle();

    expect(repo.savedLat, closeTo(9.019200, 1e-6));
    expect(repo.savedLng, closeTo(38.752500, 1e-6));
    expect(find.text('Location recorded'), findsOneWidget);
    expect(
      find.text(
          'Set the meter location before you can mark this installation complete.'),
      findsNothing,
    );
  });

  testWidgets('refreshes technician notifications when switching to Notifications tab',
      (tester) async {
    final repo = FakeTechnicianRepository();
    final auth = AuthService(ApiClient());

    await tester.pumpWidget(
      MaterialApp(
        home: TechnicianShell(
          repo: repo,
          auth: auth,
          onLogout: () {},
        ),
      ),
    );
    await tester.pumpAndSettle();

    final initialFetches = repo.notificationsFetchCount;
    expect(find.text('1'), findsWidgets); // unread badge

    // Add a new notification after initial login.
    repo.notifications = [
      ...repo.notifications,
      const TechnicianNotification(
        id: 'notif-2',
        title: 'Customer approved ticket',
        message: 'Installation approved.',
        createdAt: '2026-12-01T11:00:00Z',
        read: false,
      ),
    ];

    await tester.tap(find.text('Notifications'));
    await tester.pumpAndSettle();

    expect(repo.notificationsFetchCount, greaterThan(initialFetches));
    expect(find.text('Customer approved ticket'), findsOneWidget);
  });
}
