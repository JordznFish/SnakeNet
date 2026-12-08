'use strict';

module.exports = [
  ['Which device forwards IP packets between different networks?', 'Router', 'Repeater', 'Hub', 'Wireless access point', 'A router selects a next hop based on the destination IP address.'],
  ['Which protocol resolves domain names to IP addresses?', 'DNS', 'DHCP', 'SMTP', 'SSH', 'DNS can return IPv4 A records and IPv6 AAAA records for a name.'],
  ['Which transport protocol provides reliable, ordered delivery of a byte stream?', 'TCP', 'UDP', 'IP', 'ICMP', 'TCP uses sequence numbers, acknowledgments and retransmission.'],
  ['Which protocol can automatically lease an IPv4 address to a client?', 'DHCP', 'HTTPS', 'ARP', 'NTP', 'DHCP can provide an IPv4 address, subnet mask and other configuration.'],
  ['What does a typical Layer 2 Ethernet switch use to forward a known unicast frame?', 'Destination MAC address', 'Source IP address', 'Destination TCP port', 'DNS hostname', 'The switch looks up the destination MAC address in its forwarding table.'],
  ['What does a /24 prefix indicate in IPv4?', '24 network bits', '24 host bits', '24 usable hosts', '24 subnets', 'The first 24 bits identify the network prefix, leaving eight bits.'],
  ['Which address belongs to a private-use IPv4 range?', '192.168.1.10', '8.8.8.8', '1.1.1.1', '9.9.9.9', '192.168.0.0/16 is reserved for private internets.'],
  ['What does RTT measure?', 'Time for a round trip', 'Bytes sent per second', 'Maximum frame size', 'Percentage of lost packets', 'Round-trip time measures elapsed time from sending a request to receiving its response.'],
  ['Which protocol maps an IPv4 address to a MAC address on an Ethernet LAN?', 'ARP', 'DNS', 'TLS', 'FTP', 'ARP resolves a local IPv4 next-hop address to an Ethernet address.'],
  ['Which protocol commonly protects HTTP traffic in transit?', 'TLS', 'ARP', 'DHCP', 'ICMP', 'HTTPS uses TLS to protect HTTP traffic in transit.'],
];
