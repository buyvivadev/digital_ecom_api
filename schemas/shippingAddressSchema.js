const { z } = require("zod");

const shippingAddressFormSchema = z.object({
  name: z.string().min(3),
  address: z.string().min(10),
  contact: z.string().min(8),
  country: z.string().min(2),
  city: z.string().min(2),
  area: z.string().min(2),
  zipCode: z.string().min(4).max(10),
});

module.exports = { shippingAddressFormSchema };
