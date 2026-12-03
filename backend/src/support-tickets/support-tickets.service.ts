import { Injectable, BadRequestException, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { SupportTicket } from './support-ticket.entity';
import { Customer } from '../customers/customer.entity';
import { Device } from '../devices/device.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { TechniciansService } from '../technicians/technicians.service';
import { AuditService } from '../audit/audit.service';
import {
  AdminCreateTicketDto, AdminUpdateTicketDto, TechnicianTransitionDto,
} from './dto/ticket.dto';

@Injectable()
export class SupportTicketsService {
  constructor(
    @InjectRepository(SupportTicket)
    private readonly repo: Repository<SupportTicket>,
    @InjectRepository(Customer)
    private readonly customerRepo: Repository<Customer>,
    @InjectRepository(Device)
    private readonly deviceRepo: Repository<Device>,
    private readonly notifications: NotificationsService,
    private readonly technicians: TechniciansService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  findAll() {
    return this.repo.find({ order: { createdAt: 'DESC' } });
  }

  findRecent(limit: number) {
    return this.repo.find({ order: { createdAt: 'DESC' }, take: limit });
  }

  async findOne(id: string) {
    const ticket = await this.repo.findOneBy({ id });
    if (!ticket) throw new NotFoundException(`Ticket ${id} not found`);
    return ticket;
  }

  findByCustomer(customerId: string) {
    return this.repo.find({ where: { customerId }, order: { createdAt: 'DESC' } });
  }

  async findOneForCustomer(id: string, customerId: string) {
    const ticket = await this.repo.findOneBy({ id, customerId });
    if (!ticket) throw new NotFoundException('Ticket not found');
    return ticket;
  }

  /**
   * Map technician list filters to DB statuses.
   * Buckets are exclusive so a ticket is never listed under two filters.
   */
  private statusGroup(status?: string): string[] | undefined {
    if (!status) return undefined;
    if (status === 'assigned') return ['assigned', 'open', 'pending'];
    if (status === 'accepted') return ['accepted'];
    if (status === 'in_progress' || status === 'in progress') return ['in_progress'];
    if (status === 'awaiting_customer' || status === 'awaiting customer') {
      return ['awaiting_customer'];
    }
    if (status === 'resolved') return ['resolved', 'closed'];
    return [status];
  }

  findByTechnician(technicianId: string, status?: string) {
    const group = this.statusGroup(status);
    return this.repo.find({
      where: { technicianId, ...(group ? { status: In(group) as any } : {}) },
      order: { createdAt: 'DESC' },
    });
  }

  async findOneForTechnician(id: string, technicianId: string) {
    const ticket = await this.repo.findOneBy({ id, technicianId });
    if (!ticket) throw new NotFoundException('Ticket not found or not assigned to you');
    return ticket;
  }

  async createAdminTicket(dto: AdminCreateTicketDto) {
    let resolvedCustomerId: string | null = dto.customerId?.trim() || null;
    if (resolvedCustomerId === 'admin-escalated') resolvedCustomerId = null;

    let resolvedCustomerName = dto.customerName?.trim() || '';
    let resolvedAddress = dto.customerAddress;

    if (!resolvedCustomerId && dto.deviceId) {
      const dev =
        (await this.deviceRepo.findOneBy({ meterId: dto.deviceId }).catch(() => null)) ??
        (await this.deviceRepo.findOneBy({ id: dto.deviceId }).catch(() => null));
      if (dev?.customerId) resolvedCustomerId = dev.customerId;
    }
    if (resolvedCustomerId && !resolvedCustomerName) {
      const cust = await this.customerRepo.findOneBy({ id: resolvedCustomerId }).catch(() => null);
      if (cust) {
        resolvedCustomerName = cust.name;
        resolvedAddress = resolvedAddress ?? cust.address;
      }
    }

    let technicianName = dto.technicianName;
    if (dto.technicianId && !technicianName) {
      technicianName = (await this.technicians.findOne(dto.technicianId).catch(() => null))?.name;
    }
    const status = (dto.technicianId ? 'assigned' : dto.status || 'pending') as SupportTicket['status'];
    const now = new Date();
    const saved = await this.repo.save(
      this.repo.create({
        customerId: resolvedCustomerId,
        customerName: resolvedCustomerName || (dto.deviceId ? `Meter ${dto.deviceId}` : 'Operations'),
        type: dto.type,
        issue: dto.issue,
        description: dto.description,
        priority: dto.priority,
        customerAddress: resolvedAddress,
        deviceId: dto.deviceId,
        status,
        subject: dto.subject || dto.issue || dto.description || 'Alert Escalation',
        technicianId: dto.technicianId ?? null,
        technicianName: technicianName ?? null,
        assignedAt: dto.technicianId ? now : null,
        statusHistory: JSON.stringify([{ status, at: now.toISOString(), note: 'Created by Admin' }]),
      }),
    );
    if (dto.technicianId) {
      await this.adjustWorkload(dto.technicianId, +1);
      await this.notifications.create({
        userId: dto.technicianId,
        audience: 'technician',
        type: 'ticket_assignment',
        title: 'New ticket assigned from Alert',
        message: `${saved.type}: ${saved.description ?? saved.issue}`,
        relatedId: saved.id,
      });
    }
    if (saved.customerId) {
      await this.notifications.create({
        userId: saved.customerId,
        audience: 'customer',
        type: 'ticket_status',
        title: 'Support ticket created',
        message: dto.technicianId
          ? `A support ticket was opened for your meter and assigned to ${technicianName ?? 'a technician'}.`
          : 'A support ticket was opened for your account by operations.',
        relatedId: saved.id,
      });
    }
    await this.audit?.record({
      actor: 'Admin',
      action: 'TICKET_CREATED',
      category: 'TICKET',
      targetEntity: saved.id,
      details: `Admin created ${saved.type} ticket (status=${saved.status}, tech=${technicianName ?? 'unassigned'})`,
      status: 'SUCCESS',
    });
    return saved;
  }

  async createCustomerTicket(data: Partial<SupportTicket>) {
    const now = new Date();
    const ticket = this.repo.create({
      customerId: data.customerId,
      customerName: data.customerName,
      type: data.type,
      issue: data.issue,
      description: data.description,
      priority: data.priority,
      customerAddress: data.customerAddress,
      deviceId: data.deviceId,
      status: 'pending',
      subject: data.subject || data.issue || data.description || 'Customer Support',
      technicianId: null,
      technicianName: null,
      assignedAt: null,
      statusHistory: JSON.stringify([{
        status: 'pending',
        at: now.toISOString(),
        note: 'Submitted by customer; waiting for admin assignment',
      }]),
    });
    const saved = await this.repo.save(ticket);

    if (saved.customerId) {
      await this.notifications.create({
        userId: saved.customerId,
        audience: 'customer',
        type: 'ticket_received',
        title: 'Request received',
        message: 'Your request is in the admin queue. An admin will assign a technician.',
        relatedId: saved.id,
      });
    }
    await this.notifications.notifyAdmins({
      type: 'ticket_created',
      title: 'New support ticket',
      message: `${saved.customerName} submitted a ${saved.type} request (${saved.priority} priority).`,
      relatedId: saved.id,
    });
    await this.audit?.record({
      actor: saved.customerName || saved.customerId || 'Customer',
      action: 'CUSTOMER_TICKET_CREATED',
      category: 'TICKET',
      targetEntity: saved.id,
      details: `Customer submitted ${saved.type} ticket (${saved.priority} priority)`,
      status: 'SUCCESS',
    });
    return saved;
  }

  async update(id: string, data: AdminUpdateTicketDto) {
    const before = await this.repo.findOneBy({ id });
    if (!before) throw new NotFoundException('Ticket not found');

    const updatePayload: Partial<SupportTicket> = {};

    // 1. Record status and assignment changes in the ticket history
    const reasonText = data.reassignReason || data.reason || data.notes;
    if (reasonText) updatePayload.notes = reasonText;
    if (reasonText || data.status !== undefined || data.technicianId !== undefined) {
      let historyArr: any[] = [];
      try {
        if (before.statusHistory) {
          historyArr = JSON.parse(before.statusHistory);
          if (!Array.isArray(historyArr)) historyArr = [{ entry: before.statusHistory }];
        }
      } catch {
        historyArr = [{ entry: before.statusHistory }];
      }
      const historyEntry: Record<string, unknown> = {
        status: data.status || before.status,
        at: new Date().toISOString(),
      };
      if (reasonText) historyEntry.note = reasonText;
      if (data.technicianId !== undefined) {
        historyEntry.technicianId = data.technicianId;
      }
      historyArr.push(historyEntry);
      updatePayload.statusHistory = JSON.stringify(historyArr);
    }

    // 2. Technician handling and workload synchronization
    if (data.technicianId !== undefined) {
      updatePayload.technicianId = data.technicianId;
      if (data.technicianId) {
        try {
          const newTech = await this.technicians.findOne(data.technicianId).catch(() => null);
          if (newTech) {
            updatePayload.technicianName = newTech.name;
            updatePayload.assignedAt = new Date();
            if (before.technicianId !== data.technicianId) {
              await this.adjustWorkload(newTech.id, +1);
            }
          }
        } catch (techErr) {
          console.warn('Could not load technician details:', techErr);
        }

        // Decrement workload for previous technician if reassigned
        if (before.technicianId && before.technicianId !== data.technicianId) {
          await this.adjustWorkload(before.technicianId, -1);
        }
      } else {
        updatePayload.technicianName = null;
        updatePayload.assignedAt = null;
      }
    } else if (data.technicianName !== undefined) {
      updatePayload.technicianName = data.technicianName;
    }

    // 3. Status handling
    if (data.status !== undefined) {
      updatePayload.status = data.status as SupportTicket['status'];
      if (data.status === 'resolved' && !before.resolvedAt) {
        updatePayload.resolvedAt = new Date();
      }
      if (data.status === 'accepted' && !before.acceptedAt) {
        updatePayload.acceptedAt = new Date();
      }

      // Resolving a water meter request links the device. Registration tickets no longer gate login.
      if (data.status === 'resolved' && before.status !== 'resolved' && before.customerId) {
        const isMeterReq =
          before.type === 'Water Meter Request' ||
          before.issue?.toLowerCase().includes('water meter');
        const isRegistration =
          before.type === 'New Customer Registration' ||
          before.issue?.toLowerCase().includes('registration');

        if (isMeterReq || isRegistration) {
          try {
            const customer = await this.customerRepo.findOneBy({ id: before.customerId });
            if (customer) {
              const assignedMeter = (data.deviceId || before.deviceId || customer.meterId)?.trim();
              const customerUpdates: Partial<Customer> = { accountStatus: 'active' };
              if (isMeterReq && assignedMeter) {
                customerUpdates.meterId = assignedMeter;
                await this.deviceRepo.update({ meterId: assignedMeter }, { customerId: customer.id });
                updatePayload.deviceId = assignedMeter;
              }
              await this.customerRepo.update(customer.id, customerUpdates);
            }
          } catch (custErr) {
            console.warn('Could not update customer on ticket resolution:', custErr);
          }
        }
      }
    }

    // 4. Whitelisted SupportTicket entity fields only
    if (data.priority !== undefined) updatePayload.priority = data.priority;
    if (data.type !== undefined) updatePayload.type = data.type;
    if (data.issue !== undefined) updatePayload.issue = data.issue;
    if (data.subject !== undefined) updatePayload.subject = data.subject;
    if (data.description !== undefined) updatePayload.description = data.description;
    if (data.progressNotes !== undefined) updatePayload.progressNotes = data.progressNotes;
    if (data.rejectionReason !== undefined) updatePayload.rejectionReason = data.rejectionReason;
    if (data.customerAddress !== undefined) updatePayload.customerAddress = data.customerAddress;
    if (data.deviceId !== undefined) updatePayload.deviceId = data.deviceId;

    // Execute update with strictly valid entity columns
    await this.repo.update(id, updatePayload);
    const after = await this.repo.findOneBy({ id });

    // 5. Notifications dispatch
    if (after && (data.technicianId !== undefined || data.status !== undefined) && after.customerId) {
      await this.notifications.create({
        userId: after.customerId,
        audience: 'customer',
        type: data.technicianId ? 'ticket_assignment' : 'ticket_status',
        title: data.technicianId ? 'Technician assigned' : 'Ticket status updated',
        message: data.technicianId
          ? `${after.technicianName ?? 'A technician'} is assigned to your ticket.`
          : `Your ticket is now ${after.status.replace(/_/g, ' ')}.`,
        relatedId: after.id,
      });
    }

    if (data.technicianId && after?.technicianId) {
      await this.notifications.create({
        userId: after.technicianId,
        audience: 'technician',
        type: 'ticket_assignment',
        title: before.technicianId && before.technicianId !== after.technicianId
          ? 'Ticket reassigned to you'
          : 'New ticket assigned',
        message: `${after.type}: ${after.description ?? after.issue}`,
        relatedId: after.id,
      });
      if (before.technicianId && before.technicianId !== after.technicianId) {
        await this.notifications.create({
          userId: before.technicianId,
          audience: 'technician',
          type: 'ticket_status',
          title: 'Ticket reassigned',
          message: `Ticket "${after.type}" was reassigned to another technician.`,
          relatedId: after.id,
        });
      }
    } else if (data.status && after?.technicianId && data.status !== before.status) {
      await this.notifications.create({
        userId: after.technicianId,
        audience: 'technician',
        type: 'ticket_status',
        title: 'Ticket status updated by admin',
        message: `Ticket "${after.type}" is now ${after.status.replace(/_/g, ' ')}.`,
        relatedId: after.id,
      });
    }

    return after;
  }

  /**
   * Customer approves or rejects work after the technician marked it complete
   * (`awaiting_customer`). Approve → resolved; reject → back to in_progress.
   */
  async customerDecideInstallation(
    id: string,
    customerId: string,
    decision: 'approve' | 'reject',
    notes?: string,
  ) {
    const ticket = await this.findOneForCustomer(id, customerId);
    if (ticket.status !== 'awaiting_customer') {
      throw new BadRequestException('This ticket is not waiting for your approval');
    }

    const isMeterInstall =
      ticket.type === 'Water Meter Request' ||
      ticket.issue?.toLowerCase().includes('water meter');

    const now = new Date();
    let history: any[] = [];
    try {
      history = ticket.statusHistory ? JSON.parse(ticket.statusHistory) : [];
      if (!Array.isArray(history)) history = [{ entry: ticket.statusHistory }];
    } catch {
      history = [];
    }

    if (decision === 'approve') {
      ticket.status = 'resolved';
      ticket.resolvedAt = now;
      ticket.notes = [
        ticket.notes,
        notes?.trim()
          ? `Customer approval: ${notes.trim()}`
          : isMeterInstall
            ? 'Customer approved the installed meter'
            : 'Customer approved the completed work',
      ]
        .filter(Boolean)
        .join('\n');

      const meterId = (ticket.deviceId || '').trim();
      if (isMeterInstall && meterId) {
        await this.customerRepo.update(customerId, {
          meterId,
          accountStatus: 'active',
        });
        await this.deviceRepo.update(
          { meterId },
          { customerId, connectivity: 'ONLINE' },
        );
      }

      if (ticket.technicianId) {
        await this.decrementWorkload(ticket.technicianId, true);
        await this.notifications.create({
          userId: ticket.technicianId,
          audience: 'technician',
          type: 'ticket_status',
          title: 'Customer approved ticket',
          message: `${ticket.customerName} approved your completed work.`,
          relatedId: ticket.id,
        }).catch(() => {});
      }
      await this.notifications.notifyAdmins({
        type: 'ticket_resolved',
        title: 'Ticket approved by customer',
        message: `${ticket.customerName} approved ${ticket.type}; ticket is now resolved.`,
        relatedId: ticket.id,
      });
    } else {
      ticket.status = 'in_progress';
      ticket.rejectionReason = notes?.trim() || 'Customer rejected the completed work';
      history.push({
        status: 'awaiting_customer_rejected',
        at: now.toISOString(),
        by: customerId,
        note: ticket.rejectionReason,
      });
      if (ticket.technicianId) {
        await this.notifications.create({
          userId: ticket.technicianId,
          audience: 'technician',
          type: 'ticket_status',
          title: 'Customer requested changes',
          message: `${ticket.customerName} rejected the completed work. Please continue.`,
          relatedId: ticket.id,
        }).catch(() => {});
      }
      await this.notifications.notifyAdmins({
        type: 'ticket_status',
        title: 'Customer requested rework',
        message: `${ticket.customerName} rejected completed work on ${ticket.type}: ${ticket.rejectionReason}`,
        relatedId: ticket.id,
      });
    }

    history.push({
      status: ticket.status,
      at: now.toISOString(),
      by: customerId,
      note: decision === 'approve' ? 'Customer approved' : 'Customer rejected',
    });
    ticket.statusHistory = JSON.stringify(history);
    return this.repo.save(ticket);
  }

  /** Close obsolete registration-approval tickets created by older backend builds. */
  async closeLegacyRegistrationTickets(customerId?: string) {
    const where: any = {
      status: In(['pending', 'open', 'assigned', 'accepted', 'in_progress'] as any),
    };
    if (customerId) where.customerId = customerId;
    const tickets = await this.repo.find({ where });
    const now = new Date();
    for (const ticket of tickets) {
      const isRegistration =
        ticket.type === 'New Customer Registration' ||
        ticket.issue?.toLowerCase().includes('registration approval') ||
        ticket.description?.toLowerCase().includes('awaiting administrator approval');
      if (!isRegistration) continue;
      ticket.status = 'resolved';
      ticket.resolvedAt = now;
      ticket.notes = 'Closed automatically — registration no longer requires admin approval';
      await this.repo.save(ticket);
    }
  }

  async transitionForTechnician(
    id: string,
    technicianId: string,
    data: TechnicianTransitionDto,
  ) {
    const ticket = await this.findOneForTechnician(id, technicianId);
    const requested = data.status.toLowerCase();
    const now = new Date();
    const current = ticket.status.toLowerCase();

    if (requested === 'accepted' && !['assigned', 'open', 'pending'].includes(current)) {
      throw new BadRequestException('Only an assigned ticket can be accepted');
    }
    if (requested === 'rejected') {
      if (!data.rejectionReason?.trim()) throw new BadRequestException('A rejection reason is required');
      ticket.status = 'pending';
      ticket.rejectionReason = data.rejectionReason.trim();
      ticket.technicianId = null;
      ticket.technicianName = null;
      ticket.assignedAt = null;
      await this.decrementWorkload(technicianId, false);
    } else if (requested === 'awaiting_customer' || requested === 'resolved') {
      // Every technician completion waits for customer approval first.
      if (!['accepted', 'in_progress'].includes(current)) {
        throw new BadRequestException('Accept the ticket before completing it');
      }
      if (!data.notes?.trim()) throw new BadRequestException('Completion notes are required');

      const isMeterInstall =
        ticket.type === 'Water Meter Request' ||
        ticket.issue?.toLowerCase().includes('water meter');
      if (isMeterInstall) {
        let device = ticket.deviceId
          ? await this.deviceRepo.findOneBy({ meterId: ticket.deviceId })
          : null;
        if (!device && ticket.deviceId) {
          device = await this.deviceRepo.findOneBy({ id: ticket.deviceId });
        }
        if (!device && ticket.customerId) {
          device = await this.deviceRepo.findOneBy({ customerId: ticket.customerId });
        }
        if (!device && ticket.customerId) {
          const customer = await this.customerRepo.findOneBy({ id: ticket.customerId });
          if (customer?.meterId) {
            device = await this.deviceRepo.findOneBy({ meterId: customer.meterId });
          }
        }
        if (!device) {
          throw new BadRequestException(
            'Assign/link a water meter before completing this installation',
          );
        }
        if (device.latitude == null || device.longitude == null) {
          throw new BadRequestException(
            'Set the meter location before marking the installation complete',
          );
        }
      }

      ticket.status = 'awaiting_customer';
      ticket.notes = data.notes.trim();
      ticket.progressNotes = data.progressNotes?.trim() || ticket.progressNotes;
    } else if (requested === 'closed') {
      if (current !== 'resolved') throw new BadRequestException('Only resolved tickets can be closed');
      ticket.status = 'closed';
    } else if (requested === 'accepted') {
      ticket.status = 'accepted';
      ticket.acceptedAt = ticket.acceptedAt ?? now;
      if (data.progressNotes?.trim()) ticket.progressNotes = data.progressNotes.trim();
    } else if (requested === 'in_progress') {
      // Start work / continue after customer rejection.
      if (!['accepted', 'in_progress', 'awaiting_customer'].includes(current)) {
        throw new BadRequestException('Accept the ticket before starting work');
      }
      ticket.status = 'in_progress';
      ticket.acceptedAt = ticket.acceptedAt ?? now;
      if (data.progressNotes?.trim()) ticket.progressNotes = data.progressNotes.trim();
    } else {
      throw new BadRequestException('Unsupported ticket status transition');
    }

    let history: any[] = [];
    try {
      history = ticket.statusHistory ? JSON.parse(ticket.statusHistory) : [];
      if (!Array.isArray(history)) history = [{ entry: ticket.statusHistory }];
    } catch {
      history = [{ entry: ticket.statusHistory }];
    }
    history.push({ status: ticket.status, at: now.toISOString(), by: technicianId });
    ticket.statusHistory = JSON.stringify(history);
    const saved = await this.repo.save(ticket);

    if (requested === 'rejected') {
      if (saved.customerId) {
        await this.notifications.create({
          userId: saved.customerId,
          audience: 'customer',
          type: 'ticket_status',
          title: 'Reassigning technician',
          message: 'Your ticket was returned to the operations queue for technician reassignment.',
          relatedId: saved.id,
        });
      }
      await this.notifications.notifyAdmins({
        type: 'ticket_rejected',
        title: 'Technician declined ticket',
        message: `${saved.customerName}'s ${saved.type} ticket was declined: ${saved.rejectionReason}`,
        relatedId: saved.id,
      });
    } else {
      const customerMessage =
        saved.status === 'awaiting_customer'
          ? 'A technician completed your ticket. Open it and approve to finish, or reject if something is wrong.'
          : `Your ticket is now ${saved.status.replace(/_/g, ' ')}.`;
      if (saved.customerId) {
        await this.notifications.create({
          userId: saved.customerId,
          audience: 'customer',
          type: 'ticket_status',
          title: saved.status === 'awaiting_customer'
            ? 'Approve completed work'
            : 'Support ticket updated',
          message: customerMessage,
          relatedId: saved.id,
        });
      }
      if (saved.status === 'awaiting_customer') {
        await this.notifications.notifyAdmins({
          type: 'ticket_status',
          title: 'Work completed — awaiting customer',
          message: `${saved.technicianName ?? 'Technician'} marked ${saved.customerName}'s ${saved.type} ticket complete.`,
          relatedId: saved.id,
        });
      }
    }
    await this.audit?.record({
      actor: saved.technicianName || technicianId,
      action: 'TICKET_TRANSITIONED',
      category: 'TICKET',
      targetEntity: saved.id,
      details: `Technician transitioned ticket to ${saved.status}`,
      status: 'SUCCESS',
    });
    return saved;
  }

  /** Keeps technician.currentJobCount in step with assignments (never below zero). */
  private async adjustWorkload(technicianId: string, delta: number) {
    const tech = await this.technicians.findOne(technicianId).catch(() => null);
    if (!tech) return;
    await this.technicians
      .update(technicianId, { currentJobCount: Math.max(0, (tech.currentJobCount ?? 0) + delta) })
      .catch(() => null);
  }

  private async decrementWorkload(technicianId: string, completed: boolean) {
    const technician = await this.technicians.findOne(technicianId);
    await this.technicians.update(technicianId, {
      currentJobCount: Math.max(0, (technician.currentJobCount ?? 0) - 1),
      completedRepairs: technician.completedRepairs + (completed ? 1 : 0),
    });
  }

  count() {
    return this.repo.count();
  }

  countOpen() {
    return this.repo.createQueryBuilder('ticket')
      .where('ticket.status NOT IN (:...done)', { done: ['resolved', 'closed', 'cancelled'] })
      .getCount();
  }

  countByStatus(status: string) {
    return this.repo.countBy({ status: status as any });
  }
}
