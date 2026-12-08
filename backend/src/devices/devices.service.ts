import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  UnauthorizedException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import * as crypto from 'crypto';
import { Device, MeterLifecycleState } from './device.entity';
import { MeterLifecycleEvent, MeterLifecycleEventType } from './meter-lifecycle-event.entity';
import { ValveCommand, ExecutionTarget } from './valve-command.entity';
import { DeviceCredential } from './device-credential.entity';
import { ReadingsService } from '../readings/readings.service';
import { AlertsService } from '../alerts/alerts.service';
import { AnomalyService } from '../alerts/anomaly.service';
import { NotificationsService } from '../notifications/notifications.service';
import { WaterQualityService } from './water-quality.service';
import { Customer } from '../customers/customer.entity';
import { AuditService } from '../audit/audit.service';
import { AckValveCommandDto, CreateDeviceDto, ReadingDto, RecordLifecycleEventDto } from './dto/device.dto';
import { THRESHOLDS } from './devices.constants';
import { getDeviceApiKey, isProduction } from '../config/env';

const DEFAULT_VALVE_COMMAND_TTL_SECONDS = 120;

export interface DeviceAuthContext {
  mode: 'per_device' | 'shared_env' | 'dev_open';
  meterId: string;
  isSimulated: boolean;
}

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function timingSafeMatchHex(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'utf8');
  const b = Buffer.from(bHex, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

@Injectable()
export class DevicesService {
  constructor(
    @InjectRepository(Device) private readonly repo: Repository<Device>,
    @InjectRepository(ValveCommand) private readonly commandRepo: Repository<ValveCommand>,
    @InjectRepository(DeviceCredential) private readonly credentialRepo: Repository<DeviceCredential>,
    private readonly readings: ReadingsService,
    private readonly alerts: AlertsService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly waterQuality?: WaterQualityService,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly anomaly?: AnomalyService,
    @Optional() @InjectRepository(Customer) private readonly customerRepo?: Repository<Customer>,
    @Optional() @InjectRepository(MeterLifecycleEvent) private readonly lifecycleRepo?: Repository<MeterLifecycleEvent>,
  ) {}

  findAll() {
    return this.repo.find({ order: { createdAt: 'DESC' } });
  }

  findRecent(limit: number) {
    return this.repo.find({ order: { createdAt: 'DESC' }, take: limit });
  }

  async findOne(id: string) {
    const device = await this.repo.findOneBy({ id });
    if (!device) throw new NotFoundException(`Device ${id} not found`);
    return device;
  }

  findByMeterId(meterId: string) {
    return this.repo.findOneBy({ meterId });
  }

  findByCustomerId(customerId: string) {
    return this.repo.findOneBy({ customerId });
  }

  /** Accepts either the meter number (ESP32-001) or the database id. */
  async resolve(idOrMeterId: string) {
    const device =
      (await this.findByMeterId(idOrMeterId)) ??
      (await this.repo.findOneBy({ id: idOrMeterId }));
    if (!device) throw new NotFoundException(`Device ${idOrMeterId} not found`);
    return device;
  }

  /** Resolves a device and attaches its latest reading, current-month usage, and lifecycle history. */
  async resolveWithDetails(idOrMeterId: string) {
    const device = await this.resolve(idOrMeterId);
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [latestReading, monthlyUsageLiters, lifecycleEvents] = await Promise.all([
      this.readings.findLatestByMeterId(device.meterId).catch(() => null),
      this.readings.usageSince(device.meterId, monthStart).catch(() => 0),
      this.listLifecycleEvents(device.meterId).catch(() => []),
    ]);
    return {
      ...device,
      latestReading: latestReading ?? null,
      flowRateLpm: latestReading?.flowRateLpm ?? null,
      turbidityNtu: latestReading?.turbidityNtu ?? null,
      monthlyUsageLiters,
      lifecycleEvents,
    };
  }

  async create(dto: CreateDeviceDto) {
    if (await this.findByMeterId(dto.meterId)) {
      throw new ConflictException(`Device with Meter ID '${dto.meterId}' already exists`);
    }
    const initialLifecycle: MeterLifecycleState = dto.customerId ? 'assigned' : 'inventory';
    const created = await this.repo.save(
      this.repo.create({
        ...dto,
        lifecycleState: initialLifecycle,
      }),
    );
    if (this.lifecycleRepo) {
      await this.lifecycleRepo.save(
        this.lifecycleRepo.create({
          deviceId: created.id,
          meterId: created.meterId,
          eventType: initialLifecycle,
          notes: `Meter ${created.meterId} registered (${created.zone})`,
          recordedBy: 'Admin',
          occurredAt: new Date(),
        }),
      );
    }
    await this.audit?.record({
      actor: 'Admin',
      action: 'DEVICE_REGISTERED',
      category: 'DEVICE',
      targetEntity: created.meterId,
      details: `Registered smart water meter ${created.meterId} (${created.zone})`,
      status: 'SUCCESS',
    });
    return created;
  }

  async listLifecycleEvents(idOrMeterId: string) {
    const device = await this.resolve(idOrMeterId);
    if (!this.lifecycleRepo) return [];
    return this.lifecycleRepo.find({
      where: { deviceId: device.id },
      order: { occurredAt: 'DESC' },
      take: 50,
    });
  }

  async recordLifecycleEvent(
    idOrMeterId: string,
    dto: RecordLifecycleEventDto,
    actor = 'Admin',
  ) {
    if (!this.lifecycleRepo) {
      throw new BadRequestException('Lifecycle repository is unavailable');
    }
    const device = await this.resolve(idOrMeterId);
    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
    const latestReading = await this.readings.findLatestByMeterId(device.meterId).catch(() => null);
    const capturedFinal =
      dto.finalReadingLiters !== undefined
        ? Number(dto.finalReadingLiters)
        : latestReading
          ? Number(latestReading.totalUsageLiters)
          : null;

    if (dto.eventType === 'replaced') {
      const replacementTarget = (dto.newMeterId ?? dto.newDeviceId)?.trim();
      if (!replacementTarget) {
        throw new BadRequestException('newMeterId or newDeviceId is required when recording a replacement event');
      }
      const newDevice = await this.resolve(replacementTarget);
      if (newDevice.id === device.id) {
        throw new BadRequestException('Replacement meter must be different from the replaced meter');
      }
      if (newDevice.customerId && newDevice.customerId !== device.customerId) {
        throw new ConflictException(`Replacement meter ${newDevice.meterId} is already assigned to another customer`);
      }

      const transferCustomerId = device.customerId;
      await this.repo.update(device.id, {
        lifecycleState: 'replaced',
        connectivity: 'OFFLINE',
        replacedByDeviceId: newDevice.id,
        ...(transferCustomerId ? { customerId: null as any } : {}),
      });

      await this.repo.update(newDevice.id, {
        lifecycleState: 'active',
        connectivity: newDevice.connectivity === 'OFFLINE' ? 'ONLINE' : newDevice.connectivity,
        installedAt: newDevice.installedAt ?? occurredAt,
        ...(transferCustomerId ? { customerId: transferCustomerId } : {}),
      });

      if (transferCustomerId && this.customerRepo) {
        await this.customerRepo.update(transferCustomerId, { meterId: newDevice.meterId });
      }

      const oldEvent = await this.lifecycleRepo.save(
        this.lifecycleRepo.create({
          deviceId: device.id,
          meterId: device.meterId,
          eventType: 'replaced',
          ticketId: dto.ticketId ?? null,
          technicianId: dto.technicianId ?? null,
          finalReadingLiters: capturedFinal,
          newDeviceId: newDevice.id,
          newMeterId: newDevice.meterId,
          notes: dto.notes ?? `Replaced by ${newDevice.meterId} at final reading ${capturedFinal ?? 0} L`,
          recordedBy: actor,
          occurredAt,
        }),
      );

      const newEvent = await this.lifecycleRepo.save(
        this.lifecycleRepo.create({
          deviceId: newDevice.id,
          meterId: newDevice.meterId,
          eventType: 'installed',
          ticketId: dto.ticketId ?? null,
          technicianId: dto.technicianId ?? null,
          finalReadingLiters: 0,
          notes: `Installed replacing ${device.meterId} (rollover base ${capturedFinal ?? 0} L)`,
          recordedBy: actor,
          occurredAt,
        }),
      );

      await this.audit?.record({
        actor,
        action: 'METER_REPLACED',
        category: 'DEVICE',
        targetEntity: device.meterId,
        details: `Replaced meter ${device.meterId} (final=${capturedFinal ?? 0} L) with ${newDevice.meterId}`,
        status: 'SUCCESS',
      });

      return {
        event: oldEvent,
        replacementEvent: newEvent,
        oldDevice: await this.findOne(device.id),
        newDevice: await this.findOne(newDevice.id),
      };
    }

    const devicePatch: Partial<Device> = {};
    const evtType: MeterLifecycleEventType = dto.eventType;
    if (evtType === 'installed') {
      devicePatch.lifecycleState = 'active';
      devicePatch.installedAt = device.installedAt ?? occurredAt;
    } else if (evtType === 'activated') {
      devicePatch.lifecycleState = 'active';
      devicePatch.connectivity = 'ONLINE';
    } else if (evtType === 'calibrated') {
      devicePatch.lastCalibratedAt = occurredAt;
      if (device.lifecycleState === 'maintenance') devicePatch.lifecycleState = 'active';
    } else if (evtType === 'fault') {
      devicePatch.lifecycleState = 'maintenance';
      devicePatch.connectivity = 'WARNING';
    } else if (evtType === 'repaired') {
      devicePatch.lifecycleState = 'active';
      devicePatch.connectivity = 'ONLINE';
    } else if (evtType === 'decommissioned') {
      devicePatch.lifecycleState = 'decommissioned';
      devicePatch.connectivity = 'OFFLINE';
    } else if (evtType === 'assigned' || evtType === 'inventory') {
      devicePatch.lifecycleState = evtType;
    }

    if (Object.keys(devicePatch).length) {
      await this.repo.update(device.id, devicePatch);
    }

    const saved = await this.lifecycleRepo.save(
      this.lifecycleRepo.create({
        deviceId: device.id,
        meterId: device.meterId,
        eventType: evtType,
        ticketId: dto.ticketId ?? null,
        technicianId: dto.technicianId ?? null,
        finalReadingLiters: capturedFinal,
        notes: dto.notes ?? null,
        recordedBy: actor,
        occurredAt,
      }),
    );

    await this.audit?.record({
      actor,
      action: `METER_LIFECYCLE_${evtType.toUpperCase()}`,
      category: 'DEVICE',
      targetEntity: device.meterId,
      details: `Recorded lifecycle event '${evtType}' on ${device.meterId}${dto.notes ? `: ${dto.notes}` : ''}`,
      status: evtType === 'fault' || evtType === 'decommissioned' ? 'WARNING' : 'SUCCESS',
    });

    return { event: saved, device: await this.findOne(device.id) };
  }

  async updateByMeterId(meterId: string, data: Partial<Device>) {
    await this.repo.update({ meterId }, data);
    return this.repo.findOneBy({ meterId });
  }

  /** Removes the customer link from a meter (e.g. when an admin moves it). */
  async unassignCustomer(meterId: string) {
    await this.repo
      .createQueryBuilder()
      .update(Device)
      .set({ customerId: null } as any)
      .where('meterId = :meterId', { meterId })
      .execute();
  }

  // ── Per-Device Authentication & Credentials ───────────────────────────────

  async authenticateDeviceRequest(
    meterId: string,
    providedKey?: string,
  ): Promise<DeviceAuthContext> {
    const activeCredentials = await this.credentialRepo
      .createQueryBuilder('cred')
      .addSelect('cred.secretHash')
      .where('cred.meterId = :meterId', { meterId })
      .andWhere('cred.status = :status', { status: 'active' })
      .getMany();

    if (activeCredentials.length > 0) {
      if (!providedKey) {
        throw new UnauthorizedException(`Device API key is required for meter ${meterId}`);
      }
      const providedHash = sha256Hex(providedKey);
      const matched = activeCredentials.find((c) => timingSafeMatchHex(c.secretHash, providedHash));
      if (!matched) {
        throw new UnauthorizedException(`Invalid device credentials for meter ${meterId}`);
      }
      await this.credentialRepo.update(matched.id, { lastUsedAt: new Date() });
      return {
        mode: 'per_device',
        meterId,
        isSimulated: Boolean(matched.isSimulated),
      };
    }

    // Legacy shared-key fallback for meters that have not yet rotated to per-device keys.
    const globalExpected = getDeviceApiKey();
    if (globalExpected) {
      if (!providedKey || !timingSafeMatchHex(sha256Hex(globalExpected), sha256Hex(providedKey))) {
        throw new UnauthorizedException('Invalid device key');
      }
      return { mode: 'shared_env', meterId, isSimulated: false };
    }

    if (isProduction()) {
      throw new UnauthorizedException('Device authentication is not configured');
    }

    return { mode: 'dev_open', meterId, isSimulated: false };
  }

  async provisionOrRotateCredential(idOrMeterId: string, isSimulated = false) {
    const device = await this.resolve(idOrMeterId);
    const now = new Date();

    await this.credentialRepo.update(
      { meterId: device.meterId, status: 'active' },
      { status: 'revoked', rotatedAt: now },
    );

    const rawSecret = `aqd_${crypto.randomBytes(24).toString('hex')}`;
    const keyPrefix = rawSecret.slice(0, 12);

    const saved = await this.credentialRepo.save(
      this.credentialRepo.create({
        deviceId: device.id,
        meterId: device.meterId,
        keyPrefix,
        secretHash: sha256Hex(rawSecret),
        status: 'active',
        isSimulated,
        rotatedAt: now,
        lastUsedAt: null,
      }),
    );

    await this.audit?.record({
      actor: 'Admin',
      action: 'DEVICE_CREDENTIAL_ROTATED',
      category: 'SECURITY',
      targetEntity: device.meterId,
      details: `Rotated per-device key (${saved.keyPrefix}..., simulated=${saved.isSimulated})`,
      status: 'SUCCESS',
    });

    return {
      credentialId: saved.id,
      deviceId: device.id,
      meterId: device.meterId,
      keyPrefix: saved.keyPrefix,
      apiKey: rawSecret,
      isSimulated: saved.isSimulated,
      status: saved.status,
      createdAt: saved.createdAt,
    };
  }

  async revokeCredentials(idOrMeterId: string) {
    const device = await this.resolve(idOrMeterId);
    await this.credentialRepo.update(
      { meterId: device.meterId, status: 'active' },
      { status: 'revoked', rotatedAt: new Date() },
    );
    await this.audit?.record({
      actor: 'Admin',
      action: 'DEVICE_CREDENTIAL_REVOKED',
      category: 'SECURITY',
      targetEntity: device.meterId,
      details: `Revoked active credentials for meter ${device.meterId}`,
      status: 'WARNING',
    });
    return { success: true, meterId: device.meterId };
  }

  async listCredentials(idOrMeterId: string) {
    const device = await this.resolve(idOrMeterId);
    return this.credentialRepo.find({
      where: { meterId: device.meterId },
      order: { createdAt: 'DESC' },
    });
  }

  // ── Asynchronous Valve Command Lifecycle ──────────────────────────────────

  private getCommandTtlMs(): number {
    const sec = Number(process.env.VALVE_COMMAND_TTL_SECONDS) || DEFAULT_VALVE_COMMAND_TTL_SECONDS;
    return Math.max(5, sec) * 1000;
  }

  async expireTimedOutCommands(meterId?: string) {
    const where: any = { status: In(['pending', 'dispatched']) };
    if (meterId) where.meterId = meterId;
    const active = await this.commandRepo.find({ where });
    const now = Date.now();
    const expired: ValveCommand[] = [];

    for (const cmd of active) {
      if (cmd.expiresAt && new Date(cmd.expiresAt).getTime() <= now) {
        await this.commandRepo.update(cmd.id, {
          status: 'timed_out',
          failureReason: 'Command timed out awaiting device acknowledgement',
        });
        const updated = await this.commandRepo.findOneBy({ id: cmd.id });
        if (updated) {
          expired.push(updated);
          if (updated.customerId) {
            await this.notifications
              .create({
                userId: updated.customerId,
                audience: 'customer',
                type: 'valve_timeout',
                title: 'Valve command timed out',
                message: `Meter ${updated.meterId} did not acknowledge the request to ${updated.requestedState.toLowerCase()} the valve in time.`,
                relatedId: updated.id,
              })
              .catch(() => undefined);
          }
        }
      }
    }

    return expired;
  }

  /**
   * Queues a valve command (`pending`) without mutating `device.valveState`.
   * The confirmed `valveState` only changes once the physical/simulated device acknowledges.
   */
  async setValve(
    actorId: string,
    meterId: string,
    requested?: 'OPEN' | 'CLOSED',
    actorRole: 'customer' | 'admin' = 'customer',
  ) {
    const device = await this.findByMeterId(meterId);
    if (!device) throw new NotFoundException(`Device for meter ${meterId} not found`);
    if (device.connectivity === 'OFFLINE') {
      throw new BadRequestException('This device is offline. Reconnect it before changing the valve.');
    }

    await this.expireTimedOutCommands(meterId);

    const nextState = requested ?? (device.valveState === 'OPEN' ? 'CLOSED' : 'OPEN');
    const inFlight = await this.commandRepo.find({
      where: { meterId, status: In(['pending', 'dispatched']) },
      order: { createdAt: 'DESC' },
    });

    const matchingExisting = inFlight.find((c) => c.requestedState === nextState);
    if (matchingExisting) {
      return {
        command: matchingExisting,
        valveState: device.valveState,
        requestedState: nextState,
        pending: true,
      };
    }

    for (const stale of inFlight) {
      await this.commandRepo.update(stale.id, {
        status: 'cancelled',
        failureReason: `Superseded by ${nextState} command`,
      });
    }

    const expiresAt = new Date(Date.now() + this.getCommandTtlMs());
    const executionTarget: ExecutionTarget = device.isSimulated ? 'SIMULATOR' : 'HARDWARE';

    const command = await this.commandRepo.save(
      this.commandRepo.create({
        customerId: device.customerId || actorId,
        meterId,
        requestedState: nextState,
        status: 'pending',
        requestedById: actorId,
        requestedByRole: actorRole,
        executionTarget,
        expiresAt,
        retryCount: 0,
        maxRetries: 3,
      }),
    );

    await this.audit?.record({
      actor: `${actorRole}:${actorId}`,
      action: 'VALVE_COMMAND_QUEUED',
      category: 'DEVICE',
      targetEntity: meterId,
      details: `Queued ${nextState} valve command (${command.id}, target=${executionTarget})`,
      status: 'SUCCESS',
    });

    return {
      command,
      valveState: device.valveState,
      requestedState: nextState,
      pending: true,
    };
  }

  /** Polled by ESP32 firmware or simulator to claim pending valve commands. */
  async getPendingCommandsForDevice(meterId: string) {
    const device = await this.findByMeterId(meterId);
    if (!device) throw new NotFoundException(`Unknown meter '${meterId}'`);

    await this.expireTimedOutCommands(meterId);

    const active = await this.commandRepo.find({
      where: { meterId, status: In(['pending', 'dispatched']) },
      order: { createdAt: 'ASC' },
    });

    const now = new Date();
    const dispatchedList: ValveCommand[] = [];
    for (const cmd of active) {
      if (cmd.status === 'pending') {
        await this.commandRepo.update(cmd.id, { status: 'dispatched', dispatchedAt: now });
        const refreshed = await this.commandRepo.findOneBy({ id: cmd.id });
        if (refreshed) dispatchedList.push(refreshed);
      } else {
        dispatchedList.push(cmd);
      }
    }

    return dispatchedList;
  }

  /** Called by the meter or simulator when valve actuation succeeds or fails. */
  async acknowledgeCommand(
    meterId: string,
    commandId: string,
    dto: AckValveCommandDto,
    authContext?: DeviceAuthContext,
  ) {
    const device = await this.findByMeterId(meterId);
    if (!device) throw new NotFoundException(`Unknown meter '${meterId}'`);

    await this.expireTimedOutCommands(meterId);

    const command = await this.commandRepo.findOneBy({ id: commandId, meterId });
    if (!command) throw new NotFoundException(`Valve command ${commandId} not found for meter ${meterId}`);

    if (command.status === 'acknowledged') {
      return { command, valveState: device.valveState, idempotent: true };
    }

    if (command.status === 'timed_out' || command.status === 'cancelled') {
      throw new ConflictException(`Valve command ${commandId} is already ${command.status}`);
    }

    const now = new Date();
    const executionTarget: ExecutionTarget =
      dto.executionMode ?? (authContext?.isSimulated || device.isSimulated ? 'SIMULATOR' : 'HARDWARE');
    const simSuffix = executionTarget === 'SIMULATOR' ? ' [Simulated]' : '';

    if (dto.status === 'acknowledged') {
      const nextValveState = dto.actualValveState ?? command.requestedState;
      await this.commandRepo.update(command.id, {
        status: 'acknowledged',
        acknowledgedAt: now,
        confirmedAt: now,
        executionTarget,
        failureReason: null,
      });

      await this.updateByMeterId(meterId, {
        valveState: nextValveState,
        lastValveAckAt: now,
        lastSeenAt: now,
      });

      const updated = await this.commandRepo.findOneBy({ id: command.id });

      if (device.customerId) {
        await this.notifications
          .create({
            userId: device.customerId,
            audience: 'customer',
            type: 'valve_state',
            title: `Water valve ${nextValveState === 'OPEN' ? 'opened' : 'closed'}`,
            message: `Meter ${meterId} confirmed valve is now ${nextValveState}${simSuffix}.`,
            relatedId: device.id,
          })
          .catch(() => undefined);
      }

      await this.audit?.record({
        actor: `Device:${meterId}`,
        action: 'VALVE_COMMAND_ACKNOWLEDGED',
        category: 'DEVICE',
        targetEntity: meterId,
        details: `Confirmed valve ${nextValveState} for command ${command.id}${simSuffix}`,
        status: 'SUCCESS',
      });

      return { command: updated, valveState: nextValveState };
    }

    // Hardware/simulator reported failure
    const reason = dto.failureReason?.trim() || 'Valve actuator failed to execute command';
    await this.commandRepo.update(command.id, {
      status: 'failed',
      executionTarget,
      failureReason: reason,
    });
    const updated = await this.commandRepo.findOneBy({ id: command.id });

    await this.audit?.record({
      actor: `Device:${meterId}`,
      action: 'VALVE_COMMAND_FAILED',
      category: 'DEVICE',
      targetEntity: meterId,
      details: `Command ${command.id} failed: ${reason}${simSuffix}`,
      status: 'FAILED',
    });

    if (device.customerId) {
      await this.notifications
        .create({
          userId: device.customerId,
          audience: 'customer',
          type: 'valve_failed',
          title: 'Valve command failed',
          message: `Meter ${meterId} failed to change valve state: ${reason}${simSuffix}.`,
          relatedId: device.id,
        })
        .catch(() => undefined);
    }

    await this.notifications
      .notifyAdmins({
        type: 'valve_failed',
        title: `Valve actuation failed (${meterId})`,
        message: `Command ${command.id} failed: ${reason}${simSuffix}.`,
        relatedId: device.id,
      })
      .catch(() => undefined);

    return { command: updated, valveState: device.valveState };
  }

  async retryValveCommand(commandId: string) {
    const command = await this.commandRepo.findOneBy({ id: commandId });
    if (!command) throw new NotFoundException(`Valve command ${commandId} not found`);

    if (!['failed', 'timed_out'].includes(command.status)) {
      throw new BadRequestException(`Only failed or timed_out commands can be retried (current: ${command.status})`);
    }
    if ((command.retryCount || 0) >= (command.maxRetries || 3)) {
      throw new BadRequestException('Maximum valve command retries exceeded');
    }

    const device = await this.findByMeterId(command.meterId);
    if (device?.connectivity === 'OFFLINE') {
      throw new BadRequestException('Cannot retry command while device is offline');
    }

    await this.commandRepo.update(command.id, {
      status: 'pending',
      retryCount: (command.retryCount || 0) + 1,
      dispatchedAt: null,
      failureReason: null,
      expiresAt: new Date(Date.now() + this.getCommandTtlMs()),
    });

    return this.commandRepo.findOneBy({ id: command.id });
  }

  async listCommandsForDevice(idOrMeterId: string) {
    const device = await this.resolve(idOrMeterId);
    await this.expireTimedOutCommands(device.meterId);
    return this.commandRepo.find({
      where: { meterId: device.meterId },
      order: { createdAt: 'DESC' },
      take: 50,
    });
  }

  async getCommandForCustomer(commandId: string, customerId: string) {
    const command = await this.commandRepo.findOneBy({ id: commandId });
    if (!command || command.customerId !== customerId) {
      throw new NotFoundException('Valve command not found');
    }
    await this.expireTimedOutCommands(command.meterId);
    return this.commandRepo.findOneBy({ id: command.id });
  }

  /** Stores a meter reading, refreshes the device's live status and raises threshold alerts. */
  async ingestReading(dto: ReadingDto, authContext?: DeviceAuthContext) {
    const device = await this.findByMeterId(dto.meterId);
    if (!device) throw new NotFoundException(`Unknown meter '${dto.meterId}'`);

    await this.expireTimedOutCommands(dto.meterId);

    const deviceId = dto.deviceId || dto.meterId;
    const connectivity = dto.connectivity ?? 'ONLINE';
    const isSimulated = Boolean(dto.isSimulated || authContext?.isSimulated || device.isSimulated);

    const reading = await this.readings.create({
      deviceId,
      meterId: dto.meterId,
      flowRateLpm: dto.flowRateLpm,
      totalUsageLiters: dto.totalUsageLiters,
      turbidityNtu: dto.turbidityNtu,
      ph: dto.ph ?? null,
      conductivityUsCm: dto.conductivityUsCm ?? null,
      residualChlorineMgL: dto.residualChlorineMgL ?? null,
      temperatureC: dto.temperatureC ?? null,
      valveState: dto.valveState,
      connectivity,
      batteryPercent: dto.batteryPercent,
      sequenceNumber: dto.sequenceNumber ?? null,
      deviceTimestamp: dto.deviceTimestamp ? new Date(dto.deviceTimestamp) : null,
      isSimulated,
    });

    // Preserve any in-flight unacknowledged valve command state until explicit ack arrives.
    const activeCommand = await this.commandRepo.findOne({
      where: { meterId: dto.meterId, status: In(['pending', 'dispatched']) },
    });

    await this.updateByMeterId(dto.meterId, {
      connectivity,
      ...(activeCommand ? {} : { valveState: dto.valveState }),
      batteryPercent: dto.batteryPercent,
      lastSeenAt: new Date(),
      isSimulated,
    });

    const wqEval = this.waterQuality
      ? await this.waterQuality.evaluateReading(dto)
      : null;

    if (wqEval && (wqEval.severity === 'critical' || wqEval.severity === 'warning')) {
      const alertSeverity = wqEval.severity;
      const reasonText = wqEval.breaches.map((b) => b.message).join('; ') || `Turbidity ${dto.turbidityNtu} NTU`;
      const alert = await this.alerts.createIfNotRecent(
        dto.meterId,
        deviceId,
        'WATER_QUALITY',
        reasonText,
        alertSeverity,
        {
          customerId: device.customerId ?? null,
          category: 'water_quality',
          detectionReason: reasonText,
        },
      );
      if (alert) {
        if (device.customerId) {
          await this.notifications.create({
            userId: device.customerId,
            audience: 'customer',
            type: 'high_turbidity',
            title: alertSeverity === 'critical' ? 'Water quality alert' : 'Water quality warning',
            message: wqEval.advice,
            relatedId: device.id,
          });
        }
        await this.notifications.notifyAdmins({
          type: 'high_turbidity',
          title: `Water quality ${alertSeverity} (${dto.meterId})`,
          message: reasonText,
          relatedId: alert.id,
        });
      }
    } else if (!wqEval && dto.turbidityNtu > THRESHOLDS.turbidityNtu) {
      const alert = await this.alerts.createIfNotRecent(
        dto.meterId,
        deviceId,
        'WATER_QUALITY',
        `Turbidity ${dto.turbidityNtu} NTU exceeds ${THRESHOLDS.turbidityNtu} NTU threshold`,
        'critical',
        { customerId: device.customerId ?? null, category: 'water_quality' },
      );
      if (alert) {
        if (device.customerId) {
          await this.notifications.create({
            userId: device.customerId,
            audience: 'customer',
            type: 'high_turbidity',
            title: 'Water quality warning',
            message: `Turbidity is ${dto.turbidityNtu} NTU. Avoid drinking until inspected.`,
            relatedId: device.id,
          });
        }
        await this.notifications.notifyAdmins({
          type: 'high_turbidity',
          title: `Water quality alert (${dto.meterId})`,
          message: `Turbidity ${dto.turbidityNtu} NTU exceeds ${THRESHOLDS.turbidityNtu} NTU threshold.`,
          relatedId: alert.id,
        });
      }
    }

    if (this.anomaly) {
      const customer =
        device.customerId && this.customerRepo
          ? await this.customerRepo.findOneBy({ id: device.customerId }).catch(() => null)
          : null;
      const { flags, detections } = await this.anomaly.evaluateReading({
        device,
        reading,
        customerCategory: customer?.category ?? null,
      });

      if (flags.length > 0) {
        const isSuspicious = detections.some((d) => d.suspiciousOnly || d.ruleCode === 'SUSPICIOUS_READING');
        reading.isSuspicious = isSuspicious;
        reading.anomalyFlags = flags;
        if (typeof (this.readings as any).markAnomalyFlags === 'function') {
          await this.readings.markAnomalyFlags(reading.id, isSuspicious, flags).catch(() => undefined);
        }
      }

      for (const det of detections) {
        const alert = await this.alerts.createIfNotRecent(
          dto.meterId,
          deviceId,
          det.alertType,
          det.message,
          det.severity,
          {
            customerId: device.customerId ?? null,
            category: det.category,
            ruleCode: det.ruleCode,
            detectionReason: det.detectionReason,
          },
        );
        if (alert) {
          if (device.customerId && !det.suspiciousOnly) {
            await this.notifications.create({
              userId: device.customerId,
              audience: 'customer',
              type: 'high_flow',
              title: 'Possible Leak Detected',
              message: `${det.message} (${det.detectionReason})`,
              relatedId: device.id,
            });
          }
          await this.notifications.notifyAdmins({
            type: 'high_flow',
            title: `${det.suspiciousOnly ? 'Suspicious Reading' : 'Possible Leak Detected'} (${dto.meterId})`,
            message: `${det.message} — ${det.detectionReason}`,
            relatedId: alert.id,
          });
        }
      }
    } else if (dto.flowRateLpm > THRESHOLDS.flowRateLpm) {
      const alert = await this.alerts.createIfNotRecent(
        dto.meterId,
        deviceId,
        'POSSIBLE_LEAK',
        `Possible Leak Detected on ${dto.meterId}: flow rate ${dto.flowRateLpm} L/min exceeds ${THRESHOLDS.flowRateLpm} L/min`,
        'warning',
        {
          customerId: device.customerId ?? null,
          category: 'possible_leak',
          ruleCode: 'SUDDEN_SURGE',
          detectionReason: `Flow rate ${dto.flowRateLpm} L/min exceeded fallback threshold (${THRESHOLDS.flowRateLpm} L/min).`,
        },
      );
      if (alert) {
        if (device.customerId) {
          await this.notifications.create({
            userId: device.customerId,
            audience: 'customer',
            type: 'high_flow',
            title: 'Possible Leak Detected',
            message: `Flow rate is ${dto.flowRateLpm} L/min. Check for a possible leak.`,
            relatedId: device.id,
          });
        }
        await this.notifications.notifyAdmins({
          type: 'high_flow',
          title: `Possible Leak Detected (${dto.meterId})`,
          message: `Flow rate ${dto.flowRateLpm} L/min exceeds ${THRESHOLDS.flowRateLpm} L/min.`,
          relatedId: alert.id,
        });
      }
    }

    if (dto.batteryPercent < THRESHOLDS.batteryPercent) {
      const alert = await this.alerts.createIfNotRecent(
        dto.meterId,
        deviceId,
        'LOW_BATTERY',
        `Battery at ${dto.batteryPercent}%`,
        'warning',
        { customerId: device.customerId ?? null, category: 'battery' },
      );
      if (alert) {
        if (device.customerId) {
          await this.notifications.create({
            userId: device.customerId,
            audience: 'customer',
            type: 'low_battery',
            title: 'Low meter battery',
            message: `Meter ${dto.meterId} battery is at ${dto.batteryPercent}%. Maintenance may be needed.`,
            relatedId: device.id,
          });
        }
        await this.notifications.notifyAdmins({
          type: 'low_battery',
          title: `Low battery (${dto.meterId})`,
          message: `Meter battery dropped to ${dto.batteryPercent}%.`,
          relatedId: alert.id,
        });
      }
    }

    return reading;
  }

  count() {
    return this.repo.count();
  }

  countByConnectivity(connectivity: string) {
    return this.repo.countBy({ connectivity: connectivity as any });
  }
}
